// decisions.ts — decision records on the Playground (quantum-os#420 Phase 1, gate A3).
//
// A decision record is one closed, open-read Channel/2 channel holding exactly one post:
// the room's canonical decision JSON. The channel lives under its publisher's address as
// `<rev address>/qos-decision-<64 hex>`, so nobody else can write into it and, once
// closed, nobody (the publisher included) can add to it. Anyone can read it back for free.
//
// What this file adds over rgov-core is the *where*: one shared Channel/2 contract per
// Playground chain, named by a small pin file that RhoGov publishes beside its page
// (`DECISION_PIN_URL`). The Playground is a dev chain that gets reset; a reset changes its
// genesis and drops every contract. `scripts/playground-decisions.ts ensure` (run daily by
// the playground-decisions workflow) notices that, installs a fresh contract once, and
// rewrites the pin. Clients check the pin's genesis against the live node before they
// trust its URI, so a stale pin is refused rather than written through.

import * as core from "./rgov-core.js";
import { RNode, NodeError, type RhoValue } from "./node";
import { revAddressOf } from "./keys";

export const PLAYGROUND = "https://playground.rhobot.net";
export const DECISION_PIN_SCHEMA = "rhogov.decision-registry/v1";
/** Served by RhoGov's GitHub Pages deploy from `public/playground-decisions.json`. */
export const DECISION_PIN_URL = "https://rhovision-org.github.io/rhogov/playground-decisions.json";
/** Same file straight from the repository; CORS-open and updated without a Pages deploy. */
export const DECISION_PIN_RAW_URL = "https://raw.githubusercontent.com/rhovision-org/rhogov/main/public/playground-decisions.json";
/** The bound quantum-os already enforces for one decision post (encoded UTF-8 bytes). */
export const MAX_DECISION_BYTES = 12_000;

const HEX64 = /^[a-f0-9]{64}$/;
const URI = /^rho:id:[a-z0-9]+$/;
const REV = /^1111[1-9A-HJ-NP-Za-km-z]{20,64}$/;

export interface DecisionPin {
  schema: typeof DECISION_PIN_SCHEMA;
  network: "playground";
  endpoint: string;
  networkId: string;
  shardId: string;
  /** Genesis of the chain the contract was installed on. A reset changes it. */
  genesisBlockHash: string;
  /** Registry URI of the shared Channel/2 contract on that chain. */
  channels: string;
  /** REV address that installed it (owns only the contract's admin facet). */
  installedBy: string;
  /** Deploy id (signature) of the install, for audit. */
  installDeploy: string;
  installedAt: string;
}

export class DecisionError extends Error {}

/** Validate an untrusted pin (fetched JSON). Throws on any unexpected shape. */
export function parseDecisionPin(v: unknown, endpoint = PLAYGROUND): DecisionPin {
  const p = v as Record<string, unknown>;
  const ok = !!p && typeof p === "object" && !Array.isArray(p) &&
    p.schema === DECISION_PIN_SCHEMA && p.network === "playground" &&
    p.endpoint === endpoint && typeof p.networkId === "string" && p.networkId.length > 0 &&
    typeof p.shardId === "string" && p.shardId.startsWith("/") &&
    typeof p.genesisBlockHash === "string" && HEX64.test(p.genesisBlockHash) &&
    typeof p.channels === "string" && URI.test(p.channels) &&
    typeof p.installedBy === "string" && REV.test(p.installedBy) &&
    typeof p.installDeploy === "string" && /^[a-f0-9]{16,200}$/.test(p.installDeploy) &&
    typeof p.installedAt === "string" && !Number.isNaN(Date.parse(p.installedAt));
  if (!ok) throw new DecisionError("Not a valid Playground decision pin");
  return p as unknown as DecisionPin;
}

/** Fetch and validate the published pin. */
export async function fetchDecisionPin(url = DECISION_PIN_URL): Promise<DecisionPin> {
  const r = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new DecisionError(`Decision pin HTTP ${r.status}`);
  return parseDecisionPin(await r.json());
}

/** `qos-decision-<key>`: the channel name rgov-core's publish program requires. */
export function decisionChannelName(key: string): string {
  if (!HEX64.test(key)) throw new DecisionError("A decision key is 64 lowercase hex characters");
  return `qos-decision-${key}`;
}

export const decisionId = (publisher: string, key: string) => core.channelIdOf(publisher, decisionChannelName(key));

export type PinCheck =
  | { ok: true; height: number }
  | { ok: false; reason: "unreachable" | "wrong-network" | "reset" | "no-contract"; detail: string };

/**
 * Is this pin usable against the live node right now? Read-only: status, genesis, and one
 * free `info` read on a channel that cannot exist (the contract must answer "no such channel").
 */
export async function checkDecisionPin(pin: DecisionPin, node = new RNode(pin.endpoint)): Promise<PinCheck> {
  let status;
  try { status = await node.status(); } catch (e) { return { ok: false, reason: "unreachable", detail: String((e as Error).message ?? e) }; }
  if (status.networkId !== pin.networkId || status.shardId !== pin.shardId)
    return { ok: false, reason: "wrong-network", detail: `${status.networkId} ${status.shardId}` };
  const genesis = await node.genesis();
  if (!genesis || genesis.toLowerCase() !== pin.genesisBlockHash)
    return { ok: false, reason: "reset", detail: `live genesis ${genesis ?? "unknown"}` };
  try {
    const probe = core.channelIdOf(pin.installedBy, decisionChannelName("0".repeat(64)));
    const v = first(await node.explore(core.channelInfoProgram(pin.channels, probe)));
    if (!Array.isArray(v) || v[0] !== "gov-error" || v[1] !== "no such channel")
      return { ok: false, reason: "no-contract", detail: JSON.stringify(v).slice(0, 200) };
  } catch (e) {
    return { ok: false, reason: "no-contract", detail: String((e as Error).message ?? e) };
  }
  return { ok: true, height: status.latestBlockNumber ?? 0 };
}

/**
 * Install one shared Channel/2 contract and return the pin that names it.
 * Costs one deploy (~400k phlo). The key only gains the contract's admin facet;
 * every channel in it is still owned by whoever opened it.
 */
export async function installDecisionRegistry(key: string, endpoint = PLAYGROUND, onTick?: (s: string) => void): Promise<DecisionPin> {
  const probe = new RNode(endpoint);
  const status = await probe.status();
  const genesis = (await probe.genesis())?.toLowerCase();
  if (!genesis || !HEX64.test(genesis)) throw new DecisionError("The node did not report its genesis");
  const node = new RNode(endpoint, genesis);
  let deploy = "";
  const v = await node.deploy(`new return in {\n${core.installChannelProgram()}\n}`, key, {
    phloLimit: 1_000_000, onTick, onSubmitted: (sig) => { deploy = sig; },
  });
  let uri = "";
  const visit = (x: RhoValue): void => {
    if (!Array.isArray(x)) return;
    if (x[0] === "installed" && x[1] === "Channel" && typeof x[2] === "string") uri = x[2];
    else x.forEach(visit);
  };
  v.forEach(visit);
  if (!URI.test(uri)) throw new DecisionError(`Install landed without a Channel URI: ${JSON.stringify(v).slice(0, 200)}`);
  return parseDecisionPin({
    schema: DECISION_PIN_SCHEMA, network: "playground", endpoint, networkId: status.networkId ?? "",
    shardId: status.shardId ?? "", genesisBlockHash: genesis, channels: uri, installedBy: revAddressOf(key),
    installDeploy: deploy, installedAt: new Date().toISOString(),
  }, endpoint);
}

/**
 * Publish a decision record: open `qos-decision-<key>`, post `text` once, close it — one deploy.
 * An existing channel refuses, so the same key can never be published twice.
 */
export async function publishDecision(pin: DecisionPin, key: string, decisionKey: string, text: string,
  opts: { onTick?: (s: string) => void; onSubmitted?: (sig: string) => void; phloLimit?: number } = {}): Promise<{ id: string; deploy: string }> {
  if (new TextEncoder().encode(core.channelText.encode(text)).length > MAX_DECISION_BYTES)
    throw new DecisionError(`Decision record is over ${MAX_DECISION_BYTES} bytes; publish its hash instead`);
  const check = await checkDecisionPin(pin);
  if (!check.ok) throw new DecisionError(`Decision pin unusable (${check.reason}): ${check.detail}`);
  const node = new RNode(pin.endpoint, pin.genesisBlockHash);
  const term = core.channelPublishDecisionProgram(pin.channels, decisionChannelName(decisionKey), text);
  let deploy = "";
  const v = await node.deploy(term, key, {
    phloLimit: opts.phloLimit ?? 1_000_000, onTick: opts.onTick,
    onSubmitted: (sig) => { deploy = sig; opts.onSubmitted?.(sig); },
  });
  const id = decisionId(revAddressOf(key), decisionKey);
  const ok = v.some((x) => Array.isArray(x) && x[0] === "decision-recorded" && x[1] === id && x[2] === 1);
  if (!ok) throw new NodeError(`Decision not recorded: ${JSON.stringify(v).slice(0, 300)}`);
  return { id, deploy };
}

export interface DecisionRecord { id: string; owner: string; closed: boolean; by: string; text: string }

/** Read a decision record back — free, unsigned, from the latest finalized state. */
export async function readDecision(pin: DecisionPin, id: string, node = new RNode(pin.endpoint, pin.genesisBlockHash)): Promise<DecisionRecord | null> {
  const info = first(await node.explore(core.channelInfoProgram(pin.channels, id)));
  if (Array.isArray(info) && info[0] === "gov-error" && info[1] === "no such channel") return null;
  const m = Array.isArray(info) && info[0] === "info" ? info[1] as Record<string, RhoValue> : null;
  if (!m || m.id !== id || typeof m.owner !== "string") throw new DecisionError(`Unexpected info answer: ${JSON.stringify(info).slice(0, 200)}`);
  const posts = first(await node.explore(core.channelPostsProgram(pin.channels, id, 0, 2)));
  const list = Array.isArray(posts) && posts[0] === "posts" && Array.isArray(posts[2]) ? posts[2] as Record<string, RhoValue>[] : null;
  if (!list || list.length !== 1 || typeof list[0]?.text !== "string")
    throw new DecisionError(`A decision channel holds exactly one post: ${JSON.stringify(posts).slice(0, 200)}`);
  return { id, owner: m.owner, closed: m.closed === true, by: String(list[0].by), text: core.channelText.decode(list[0].text) };
}

function first(values: RhoValue[]): RhoValue {
  return values.length === 1 ? values[0] : values;
}
