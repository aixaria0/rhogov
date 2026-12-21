// Decision records on the Playground, from the command line (quantum-os#420, gate A3).
//
//   npx tsx scripts/playground-decisions.ts check   [--pin public/playground-decisions.json]
//   npx tsx scripts/playground-decisions.ts ensure  [--pin public/playground-decisions.json]
//   npx tsx scripts/playground-decisions.ts publish <64-hex key> <file>     (key: RHOGOV_KEY)
//   npx tsx scripts/playground-decisions.ts read    <rev address>/qos-decision-<64 hex>
//
// check   Read-only. Exit 0 when the pin names a live contract on the live genesis,
//         2 when the Playground was reset or the contract is missing, 1 when the node
//         is unreachable or serves another network.
// ensure  check, and only on exit 2: fund a fresh throwaway key from the faucet, install
//         one Channel/2 contract, publish and read back one smoke decision, then rewrite
//         the pin. One install per Playground reset; nothing is sent when the pin is good.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  PLAYGROUND, checkDecisionPin, installDecisionRegistry, parseDecisionPin,
  publishDecision, readDecision, type DecisionPin,
} from "../src/chain/decisions";
import { generateKey, isValidKey, revAddressOf } from "../src/chain/keys";
import { RNode } from "../src/chain/node";

const args = process.argv.slice(2);
const flag = (name: string, dflt: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : dflt;
};
const pinPath = flag("--pin", "public/playground-decisions.json");
// --node points at a disposable localnet in CI; the published pin is always the Playground's.
const endpoint = flag("--node", PLAYGROUND).replace(/\/+$/, "");
const [cmd, ...rest] = args;
const log = (...m: unknown[]) => console.error(...m);

function loadPin(): DecisionPin | null {
  if (!existsSync(pinPath)) return null;
  return parseDecisionPin(JSON.parse(readFileSync(pinPath, "utf8")), endpoint);
}

async function check(): Promise<number> {
  const pin = loadPin();
  if (!pin) {
    const status = await new RNode(endpoint).status().catch(() => null);
    if (!status) { log("no pin, and the Playground is unreachable"); return 1; }
    log(`no pin at ${pinPath}`);
    return 2;
  }
  const r = await checkDecisionPin(pin);
  console.log(JSON.stringify({ pin: pinPath, channels: pin.channels, genesis: pin.genesisBlockHash, ...r }));
  return r.ok ? 0 : r.reason === "reset" || r.reason === "no-contract" ? 2 : 1;
}

async function fund(key: string) {
  // Settlement checks compare against the chain's genesis, so the node must know it.
  const genesis = (await new RNode(endpoint).genesis())?.toLowerCase() ?? undefined;
  const node = new RNode(endpoint, genesis);
  const addr = revAddressOf(key);
  const have = await node.balance(addr).catch(() => null);
  if (have && have > 0) { log(`${addr} already holds ${have} dust`); return; }
  const reply = await node.faucet(addr);
  log(`faucet → ${addr}: ${reply}`);
  let drip = "";
  try { drip = String(JSON.parse(reply)?.deployId ?? ""); } catch { /* not JSON: no id to follow */ }
  // Follow the drip's own deploy as well as the balance: a failed drip is reported, not waited out.
  for (let i = 0; i < 80; i++) {
    let state = "unknown";
    if (/^[a-f0-9]{16,200}$/.test(drip)) {
      try { state = await node.deployStatus(drip); } catch (e) { state = `status read failed: ${(e as Error).message}`; }
      if (state === "failed") throw new Error(`faucet drip ${drip} finalized with an error`);
    }
    let b: number | null = null, berr = "";
    try { b = await node.balance(addr); } catch (e) { berr = (e as Error).message; }
    if (b && b > 0) { log(`funded: ${b} dust`); return; }
    if (i % 6 === 0) log(`waiting for funds: drip ${state}, balance ${b ?? `unknown ${berr}`}`);
    await new Promise((r) => setTimeout(r, 7500));
  }
  throw new Error("faucet funds did not arrive within 10 minutes");
}

async function ensure(): Promise<number> {
  const state = await check();
  if (state !== 2) return state;
  const key = process.env.RHOGOV_KEY && isValidKey(process.env.RHOGOV_KEY) ? process.env.RHOGOV_KEY : generateKey();
  await fund(key);
  const pin = await installDecisionRegistry(key, endpoint, (s) => log(`install: ${s}`));
  log(`installed Channel/2 at ${pin.channels} on genesis ${pin.genesisBlockHash}`);
  // Prove the write and read paths before telling anyone to use them.
  const smokeKey = createHash("sha256").update(`rhogov-decision-smoke/${pin.genesisBlockHash}`).digest("hex");
  const text = JSON.stringify({ schema: "rhogov.decision-smoke/v1", genesis: pin.genesisBlockHash, at: pin.installedAt });
  const { id } = await publishDecision(pin, key, smokeKey, text, { onTick: (s) => log(`smoke: ${s}`) });
  const back = await readDecision(pin, id);
  if (!back || back.text !== text || !back.closed) throw new Error(`smoke read-back mismatch: ${JSON.stringify(back)}`);
  log(`smoke decision ${id} read back`);
  writeFileSync(pinPath, JSON.stringify(pin, null, 2) + "\n");
  console.log(JSON.stringify({ updated: pinPath, channels: pin.channels, genesis: pin.genesisBlockHash, smoke: id }));
  return 0;
}

async function main(): Promise<number> {
  switch (cmd) {
    case "check": return check();
    case "ensure": return ensure();
    case "publish": {
      const [dkey, file] = rest;
      const key = process.env.RHOGOV_KEY ?? "";
      if (!isValidKey(key) || !dkey || !file) { log("usage: RHOGOV_KEY=<hex> publish <64-hex key> <file>"); return 1; }
      const pin = loadPin();
      if (!pin) { log(`no pin at ${pinPath}`); return 1; }
      const r = await publishDecision(pin, key, dkey, readFileSync(file, "utf8"), { onTick: (s) => log(s) });
      console.log(JSON.stringify(r));
      return 0;
    }
    case "read": {
      const pin = loadPin();
      if (!pin || !rest[0]) { log("usage: read <rev address>/qos-decision-<64 hex>"); return 1; }
      const r = await readDecision(pin, rest[0]);
      console.log(JSON.stringify(r, null, 2));
      return r ? 0 : 2;
    }
    default:
      log("usage: check | ensure | publish <key> <file> | read <id>");
      return 1;
  }
}

main().then((code) => process.exit(code), (e) => { log(e instanceof Error ? e.message : e); process.exit(1); });
