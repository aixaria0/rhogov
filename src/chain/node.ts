// node.ts — rholo's HTTP API, from the browser.
//
// Three operations, and the difference is what the node does with your term:
//
//   status  — what the node is (shard, height, phlo floor).
//   explore — run a read-only term and get its values back. Unsigned, free, no
//             block. rho:rchain:deployerId / deployId are NOT bound here.
//   deploy  — sign a term, submit it, and wait for its inclusion block to finalize.
//             The settlement route checks finality. The execution route supplies the result.
//
// Values arrive as rholo's externally tagged RhoExpr. Since AUDIT C38 the
// payload sits under a `data` envelope ({"ExprInt":{"data":42}}); older builds
// sent it bare ({"ExprInt":42}) and maps as [[k, v], …] pairs. `decode` accepts
// every one of those spellings (spec/API-SCHEMA.md rule 1, "the client accepting
// both forms").

import { type DeployData, revAddressOf, signDeployData, signLegacyDeployData } from "./keys";
import { exploreAdmissionRefusal } from "./errors";
import TESTNET_RELEASE from "./releases/testnet.json" with { type: "json" };

export type RhoValue =
  | null
  | boolean
  | number
  | string
  | RhoValue[]
  | { [k: string]: RhoValue }
  | Unforgeable;

export interface Unforgeable { unforgeable: string; hex: string }

export const isUnforgeable = (v: unknown): v is Unforgeable =>
  !!v && typeof v === "object" && !Array.isArray(v) && "unforgeable" in (v as object) && "hex" in (v as object);

const isEnvelope = (p: unknown): p is { data: unknown } =>
  !!p && typeof p === "object" && !Array.isArray(p) && Object.keys(p as object).length === 1 && "data" in (p as object);

/** RhoExpr JSON → plain JS. Sets and tuples become arrays (a wire property). */
export function decode(node: unknown): RhoValue {
  if (node === null || node === undefined) return null;
  if (typeof node !== "object") return node as RhoValue;
  const entries = Object.entries(node as object);
  if (entries.length !== 1) return node as RhoValue;
  const [tag, payload] = entries[0];
  const body = isEnvelope(payload) ? payload.data : payload;
  switch (tag) {
    case "ExprPar": case "ExprTuple": case "ExprList": case "ExprSet":
      return (body as unknown[]).map(decode);
    case "ExprMap": {
      const pairs: [string, unknown][] = Array.isArray(body) ? (body as [string, unknown][]) : Object.entries(body as object);
      return Object.fromEntries(pairs.map(([k, v]) => [String(k), decode(v)]));
    }
    case "ExprBool": case "ExprInt": case "ExprString": case "ExprUri":
      return body as RhoValue;
    case "ExprBytes":
      return `0x${String(body)}`;
    case "ExprUnforg": {
      const [t2, p2] = Object.entries(body as object)[0] ?? ["?", ""];
      return { unforgeable: t2, hex: String(isEnvelope(p2) ? p2.data : p2) };
    }
    default:
      return tag.startsWith("Expr") ? decode(body) : (node as RhoValue);
  }
}

/** Node-reported post-state observation, not contract identity or finality evidence. */
export interface PinnedExplore {
  readonly observedBlockHash: string;
  readonly readAt: "pinned-block-post-state";
  readonly values: readonly RhoValue[];
}

export interface NodeStatus {
  version?: { api?: string; node?: string };
  networkId?: string;
  shardId?: string;
  minPhloPrice?: number;
  latestBlockNumber?: number;
  devMode?: boolean;
  proposeOnDeploy?: boolean;
  autopropose?: boolean;
}

export class NodeError extends Error {
  constructor(message: string, public readonly httpStatus?: number, options?: ErrorOptions) {
    super(message, options);
  }
}

const rev = (dust: number) => `${(dust / 1e8).toLocaleString(undefined, { maximumFractionDigits: 4 })} REV`;

/**
 * A write's progress callback. `act()` attaches two hooks to it, which travel
 * with the callback through Gov to here: `review` is asked with the exact term
 * before it is signed (gov.ts), and `signed` gets the signature after signing and
 * before the deploy leaves the browser, so a write that might still land can be
 * remembered across a reload.
 */
export type Tick = ((s: string) => void) & { review?: (term: string) => Promise<boolean>; signed?: (sig: string, genesis?: string) => void };

/** Not enough REV to pre-charge a deploy. `faucet` = this node can hand out test REV. */
export class InsufficientFunds extends NodeError {
  constructor(public have: number, public need: number, public faucet: boolean) {
    super(`Not enough REV: this action reserves up to ${rev(need)} for its fee and your balance is ${rev(have)}. ` +
      (faucet ? "Press “Get test REV” (on Account, or in the setup steps) and try again once it arrives — it lands with the next block."
              : "Ask someone to send REV to your address (Account), then try again."));
  }
}

/**
 * A deploy that may or may not have been carried, after rhogov has checked as
 * long as it reasonably can. Its `sig` is how to look for it again. Repeating
 * the action could do it twice, so the message says so and nothing suggests it.
 */
export class StillUnknown extends NodeError {
  constructor(public sig: string, message: string) { super(message); }
}

/** The deploy ran in a block and failed. Its fee was charged. */
export class DeployFailed extends NodeError {}
export class DeployRefused extends NodeError {}

class NodeHttpError extends NodeError {
  constructor(public status: number, message: string) { super(message, status); }
}

class Unconfirmed extends NodeError {}

interface DeploySettlement {
  deployId?: string;
  stage?: string;
  finalized?: boolean;
  settlementConfirmed?: boolean;
  blockHash?: string;
}

interface ExecutedDeploy {
  deployResult?: unknown[];
  deployError?: unknown;
  block?: { blockHash?: string };
}

/** The newest block per node URL, shared by every RNode so one writer's block is every reader's. */
const tips = new Map<string, { hash: string; at: number }>();

// This exact playground release predates D-1. Retire this compatibility entry when it rolls forward.
const LEGACY_PLAYGROUND = {
  endpoint: "https://playground.rhobot.net",
  genesis: "edd277849ea96848f983d854fa8eb92d942fda2e6b9d4937d4827da423a9f8d9",
  build: "rholo node 0.1.0 (a5259969a7c5673ccdfc5dad97981d0a3607fcf0)",
};
// Exact build shipped in Quantum OS's legacy localnet fixture (rhogov#143).
const LEGACY_LOCALNET_BUILD = "RChain Node 0.1.0 (bc80abbba42661f0252c04f931e6a4ac58bb6737)";

export class RNode {
  constructor(public url: string, private expectedGenesis?: string) {}

  private get base() { return this.url.replace(/\/+$/, ""); }

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    let res: Response;
    try {
      // A request that never answers would leave a screen "reading" forever; a
      // node's own explore deadline is 60 s, so give up a little after that.
      res = await fetch(this.base + path, { ...init, signal: AbortSignal.timeout(75_000) });
    } catch (e) {
      const why = (e as Error).name === "TimeoutError" ? "no answer in 75 s" : (e as Error).message;
      throw new NodeError(`Can't reach the node at ${this.url} (${why})`);
    }
    const text = await res.text();
    let body: unknown;
    try { body = JSON.parse(text); } catch { body = text; }
    if (!res.ok) throw new NodeHttpError(res.status, typeof body === "string" ? body.slice(0, 400) : `HTTP ${res.status}`);
    return body;
  }

  private post(path: string, body: unknown) {
    return this.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  }

  status(): Promise<NodeStatus> {
    return this.request("/api/status") as Promise<NodeStatus>;
  }

  /** The newest block's hash, cached briefly so a screenful of reads shares one anchor. */
  private async latestHash(): Promise<string | null> {
    const tip = tips.get(this.base);
    if (tip && Date.now() - tip.at < 1500) return tip.hash;
    const blocks = (await this.request("/api/blocks/1")) as { blockHash?: string }[];
    const hash = blocks?.[0]?.blockHash ?? null;
    if (hash) tips.set(this.base, { hash, at: Date.now() });
    return hash;
  }

  /** Fresh finalized anchor for explicit evidence reads; no unfinalized or cached fallback. */
  async evidenceAnchor(): Promise<string> {
    const finalized = async (hash: string): Promise<boolean> => {
      try {
        return await this.request(`/api/is-finalized/${encodeURIComponent(hash)}`) === true;
      } catch { return false; }
    };
    const latest = await this.request("/api/blocks/1") as { blockHash?: string }[];
    const latestHash = Array.isArray(latest) ? latest[0]?.blockHash : undefined;
    if (typeof latestHash === "string" && /^[0-9a-f]{64}$/i.test(latestHash) && await finalized(latestHash)) {
      return latestHash;
    }
    const status = await this.status().catch(() => null);
    const height = status?.latestBlockNumber;
    if (typeof height === "number" && Number.isSafeInteger(height) && height >= 0) {
      for (let end = height, tries = 0; end >= 0 && tries < 4; tries++, end -= 50) {
        const from = Math.max(0, end - 49);
        const blocks = await this.request(`/api/blocks/${from}/${end}`) as { blockHash?: string; blockNumber?: number }[];
        if (Array.isArray(blocks)) {
          const ordered = [...blocks].sort((a, b) => (b.blockNumber ?? -1) - (a.blockNumber ?? -1));
          for (const block of ordered) {
            const hash = block?.blockHash;
            if (typeof hash === "string" && /^[0-9a-f]{64}$/i.test(hash) && await finalized(hash)) return hash;
          }
        }
      }
    }
    throw new NodeError("No finalized evidence block available");
  }

  /** Strict post-state read against one specified block. Never falls back. */
  async exploreAt(term: string, blockHash: string): Promise<RhoValue[]> {
    if (!/^[0-9a-f]{64}$/i.test(blockHash)) throw new NodeError("Invalid evidence block hash");
    const readOnce = async (): Promise<RhoValue[]> => {
      const r = await this.post("/api/explore-deploy-by-block-hash", { term, blockHash, usePreStateHash: false });
      const expr = (r as { expr?: unknown[] } | null)?.expr;
      if (!Array.isArray(expr) || !expr.length) throw new NodeError("Missing pinned evidence response");
      return expr.map(decode);
    };
    const backoff = [1000, 2000];
    for (let attempt = 0; ; attempt++) {
      try { return await readOnce(); }
      catch (e) {
        if (!(e instanceof NodeError) || !exploreAdmissionRefusal(e.message, e.httpStatus)) throw e;
        if (attempt >= backoff.length) {
          throw new NodeError("Node too busy to read right now. Wait a moment and try again.", e.httpStatus, { cause: e });
        }
        await new Promise<void>(resolve => setTimeout(resolve, backoff[attempt] + Math.floor(Math.random() * 201)));
      }
    }
  }

  /**
   * The hash of this node's genesis block: what tells one chain from another at
   * the same URL. A network restarted from a new genesis answers a different hash.
   */
  async genesis(): Promise<string | null> {
    const blocks = (await this.request("/api/blocks/0/0")) as { blockHash?: string; blockNumber?: number }[];
    const b = Array.isArray(blocks) ? blocks.find((x) => x.blockNumber === 0) : null;
    return b?.blockHash ?? null;
  }

  private async deployIdentity(status: NodeStatus, shardId: string): Promise<{ genesisHash: string; legacy: boolean }> {
    const release = this.base === TESTNET_RELEASE.endpoint ? TESTNET_RELEASE : null;
    const build = status.version?.node;
    const playground = this.base === LEGACY_PLAYGROUND.endpoint && build === LEGACY_PLAYGROUND.build;
    if (build === LEGACY_LOCALNET_BUILD || (build === LEGACY_PLAYGROUND.build && !playground)) {
      throw new NodeError("This Rholo build predates genesis-bound HTTP deploy signing. Upgrade the node before sending.");
    }
    const pinned = release?.genesisBlockHash ?? (playground ? LEGACY_PLAYGROUND.genesis : this.expectedGenesis);
    if (!pinned || !/^[a-f0-9]{64}$/i.test(pinned)) {
      throw new NodeError("This network has no accepted genesis for signing. Check the network in setup before sending.");
    }
    if ((release && (status.networkId !== release.networkId || shardId !== release.shardId)) ||
        (this.expectedGenesis && this.expectedGenesis.toLowerCase() !== pinned.toLowerCase())) {
      throw new NodeError("This node serves a different chain from the one selected. Check the network before sending.");
    }
    const topology = await this.request("/api/v1/shards") as {
      primaryShard?: string; shards?: { shardId?: string; genesisHash?: string }[];
    };
    const shard = topology.shards?.find((row) => row.shardId === shardId);
    // Older builds omit the field. The block-zero range belongs only to the primary shard.
    const observed = shard?.genesisHash ?? (
      shard && topology.primaryShard === shardId ? await this.genesis() : null
    );
    if (typeof observed !== "string" || observed.toLowerCase() !== pinned.toLowerCase()) {
      throw new NodeError("The node did not report the expected genesis for this shard. Check the network before sending.");
    }
    return { genesisHash: pinned, legacy: playground && shard?.genesisHash == null };
  }

  /** Forget the cached tip — after a write, so the next read sees it. */
  invalidate() { tips.delete(this.base); }

  /**
   * Run a read-only term; answers what it sent to its first `new`-bound name
   * (or @"out").
   *
   * Evaluated against the NEWEST block, not the last finalized one: plain
   * /api/explore-deploy reads finalized state, which trails by a block or more,
   * so a vote you just cast would not show up yet. Governance state you can see
   * a moment after you act is worth the small chance of an orphaned block.
   * Falls back to the finalized read if the node lacks the by-hash route.
   */
  async explore(term: string): Promise<RhoValue[]> {
    const pick = (r: unknown): RhoValue[] => {
      if (typeof r === "string") throw new NodeError(r);
      return (((r ?? {}) as { expr?: unknown[] }).expr ?? []).map(decode);
    };
    let blockHash = await this.latestHash().catch(() => null);
    const readOnce = async () => {
      if (blockHash) {
        try {
          return pick(await this.post("/api/explore-deploy-by-block-hash", { term, blockHash, usePreStateHash: false }));
        } catch (e) {
          // A busy response is not an absent route. Keep the same read anchor.
          if (!(e instanceof NodeError) || exploreAdmissionRefusal(e.message, e.httpStatus)
              || !(e.httpStatus === 404 || /not found|404|unknown route/i.test(e.message))) throw e;
          blockHash = null; // older node: the finalized endpoint is the fallback
        }
      }
      return pick(await this.post("/api/explore-deploy", term));
    };

    // A read-only term may be retried after admission refusal. In-flight
    // admission on Rholo answers 429 with Retry-After: 1; jitter avoids having
    // concurrent screen reads all contend for the slot again at the same time.
    // This loop never surrounds signing, deployment, or settlement.
    const backoff = [1000, 2000];
    for (let attempt = 0; ; attempt++) {
      try { return await readOnce(); }
      catch (e) {
        if (!(e instanceof NodeError) || !exploreAdmissionRefusal(e.message, e.httpStatus)) throw e;
        if (attempt >= backoff.length) {
          throw new NodeError("Node too busy to read right now. Wait a moment and try again.", e.httpStatus, { cause: e });
        }
        await new Promise<void>(resolve => setTimeout(resolve, backoff[attempt] + Math.floor(Math.random() * 201)));
      }
    }
  }

  /** Unsigned POST against one explicitly selected post-state; never use the tip fallback. */
  async explorePinnedAt(term: string, blockHash: string): Promise<PinnedExplore> {
    if (typeof blockHash !== "string" || !/^[0-9a-f]{64}$/.test(blockHash)) {
      throw new NodeError("Invalid pinned explore block hash");
    }
    const raw = await this.request("/api/explore-deploy-by-block-hash", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ term, blockHash, usePreStateHash: false }),
      credentials: "omit",
      redirect: "error",
    });
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new NodeError("Invalid pinned explore response");
    }
    const { block, expr } = raw as { block?: unknown; expr?: unknown };
    if (!block || typeof block !== "object" || Array.isArray(block) ||
        (block as { blockHash?: unknown }).blockHash !== blockHash) {
      throw new NodeError("Pinned explore response block mismatch or unavailable");
    }
    if (!Array.isArray(expr)) throw new NodeError("Missing pinned explore expressions");
    return Object.freeze({
      observedBlockHash: blockHash,
      readAt: "pinned-block-post-state",
      values: Object.freeze(expr.map(decode)),
    });
  }

  /** Sign and submit. Returns the deploy's signature, which is how it is found again. */
  async submit(term: string, key: string, phloLimit = 1_000_000, beforeSend?: (sig: string, genesis: string) => void): Promise<string> {
    const st = await this.status().catch(() => ({} as NodeStatus));
    // The shard a deploy must carry is the chain's own — `/testnet`, `/playground`, `/root`. The node
    // reports the full id in `/api/status` and refuses a deploy that names any other one
    // (`deploys_shard_identifier`), so a bare "root" is not a shard id on either rebuilt network.
    // The other fields below tolerate a status we could not read; this one cannot, because a guessed
    // shard is a deploy the node throws away.
    const shardId = st.shardId;
    if (!shardId) throw new NodeError("the node did not report its shardId; the deploy would be refused");
    const identity = await this.deployIdentity(st, shardId);
    // The node pre-charges phloLimit × phloPrice, and a deploy it cannot charge
    // fails with no useful reason ("deploy error message not available…").
    // Check first and say what is actually wrong.
    const price = Math.max(1, st.minPhloPrice ?? 1);
    const bal = await this.balance(revAddressOf(key));
    if (bal !== null && bal < phloLimit * price) throw new InsufficientFunds(bal, phloLimit * price, !!st.devMode);
    const data: DeployData = {
      term,
      timestamp: Date.now(),
      phloPrice: price,
      phloLimit,
      validAfterBlockNumber: Math.max(0, (st.latestBlockNumber ?? 0) - 1),
      shardId,
    };
    const { deployer, signature } = identity.legacy
      ? signLegacyDeployData(data, key)
      : signDeployData(data, key, identity.genesisHash);
    beforeSend?.(signature, identity.genesisHash); // Persist the receipt before the POST.
    let reply: unknown;
    try {
      reply = await this.post("/api/deploy", { data, deployer, signature, sigAlgorithm: "secp256k1" });
    } catch (e) {
      // Only a definite admission refusal clears the receipt. An opaque refusal,
      // timeout or unavailable gateway can occur after the node carried the deploy.
      if (e instanceof NodeHttpError && e.status === 400 &&
          /^(Deploy signature is invalid|Invalid signature|Deploy shardId |Phlo price |Deploy validAfterBlockNumber )/i.test(e.message)) throw new DeployRefused(e.message);
      throw new Unconfirmed(String(e));
    }
    const text = typeof reply === "string" ? reply : JSON.stringify(reply);
    if (!/^success(?:[!\s]|$)/i.test(text)) throw new Unconfirmed(text);
    return signature;
  }

  private async settlement(sig: string): Promise<DeploySettlement> {
    try {
      const row = await this.request(`/api/v1/deploy-settlement/${encodeURIComponent(sig)}`) as DeploySettlement;
      if (row?.deployId !== sig) throw new NodeError("The node did not report settlement for this deploy.");
      return row;
    } catch (e) {
      // The pinned playground predates the settlement route. Its block-specific
      // finality read is still authoritative for the execution's inclusion block.
      if (!(e instanceof NodeHttpError) || e.status !== 404 || this.base !== LEGACY_PLAYGROUND.endpoint ||
          this.expectedGenesis !== LEGACY_PLAYGROUND.genesis ||
          (await this.status()).version?.node !== LEGACY_PLAYGROUND.build) throw e;
      const row = await this.executionStatus(sig);
      const success = row?.ProcessedWithSuccess ?? row?.processedWithSuccess;
      const failure = row?.ProcessedWithError ?? row?.processedWithError;
      const blockHash = (success ?? failure)?.block?.blockHash;
      if (!blockHash) return { deployId: sig, stage: "notProcessed" };
      const finalized = await this.request(`/api/is-finalized/${encodeURIComponent(blockHash)}`) === true;
      return { deployId: sig, finalized, blockHash, settlementConfirmed: finalized && !!success,
        stage: finalized ? (success ? "finalizedSuccess" : "finalizedError") : "includedUnfinalized" };
    }
  }

  private async executionStatus(sig: string): Promise<Record<string, ExecutedDeploy>> {
    return await this.request(`/api/v1/deploy-status/${encodeURIComponent(sig)}`) as Record<string, ExecutedDeploy>;
  }

  private async execution(sig: string, settlement: DeploySettlement): Promise<ExecutedDeploy | null> {
    const row = await this.executionStatus(sig);
    const executed = settlement.stage === "finalizedSuccess"
      ? row?.ProcessedWithSuccess ?? row?.processedWithSuccess
      : row?.ProcessedWithError ?? row?.processedWithError;
    return executed?.block?.blockHash === settlement.blockHash ? executed ?? null : null;
  }

  private async terminal(sig: string, row: DeploySettlement): Promise<"landed" | "failed" | null> {
    if (row.finalized !== true || !row.blockHash) return null;
    const succeeded = row.stage === "finalizedSuccess" && row.settlementConfirmed === true;
    if (!succeeded && row.stage !== "finalizedError") return null;
    const expected = this.expectedGenesis;
    if (!expected || (await this.genesis())?.toLowerCase() !== expected.toLowerCase()) {
      throw new StillUnknown(sig, "This deploy's original chain cannot be verified here. Keep its saved signature and check the original network.");
    }
    return succeeded ? "landed" : "failed";
  }

  /** Wait for settlement, then read the result from that same inclusion block. */
  async outcome(sig: string, { timeoutMs = 15 * 60_000, onTick, unconfirmed = false }: { timeoutMs?: number; onTick?: (s: string) => void; unconfirmed?: boolean } = {}): Promise<RhoValue[]> {
    const start = Date.now(), until = start + timeoutMs;
    let delay = 800;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 1.4, 4000);
      try {
        const row = await this.settlement(sig);
        const terminal = await this.terminal(sig, row);
        if (terminal) {
          const executed = await this.execution(sig, row);
          if (terminal === "failed") {
            const reason = executed?.deployError;
            const detail = reason ? ` The node said: ${String(reason).slice(0, 400)}` : "";
            throw new DeployFailed(`The deploy finalized with an error. Its fee was still charged.${detail}`);
          }
          if (Array.isArray(executed?.deployResult)) {
            this.invalidate();
            return executed.deployResult.map(decode);
          }
        }
        onTick?.(row.stage === "includedUnfinalized" || row.stage === "finalityUnknown" ? "finalizing"
          : row.stage === "pooled" ? "Pooled"
          : unconfirmed ? "unconfirmed"
          : Date.now() - start > 4 * 60_000 ? "slow" : "waiting");
      } catch (e) {
        if (e instanceof DeployFailed || e instanceof StillUnknown) throw e;
      }
    }
    throw new StillUnknown(sig, "The node hasn't confirmed finality for this deploy yet. Don't repeat it yet: check the saved signature in Account or look for the community you already started.");
  }

  /** One check of a saved write. Clear its receipt only after finality. */
  async deployStatus(sig: string): Promise<"landed" | "failed" | "waiting"> {
    const row = await this.settlement(sig);
    const status = await this.terminal(sig, row);
    if (status === "landed") this.invalidate();
    return status ?? "waiting";
  }

  /** Save the signature and its chain before submission, then follow that receipt. */
  async deploy(term: string, key: string, opts: { phloLimit?: number; onTick?: Tick; onSubmitted?: (sig: string, genesis: string) => void } = {}): Promise<RhoValue[]> {
    let receipt: { sig: string; genesis: string } | undefined;
    let unconfirmed = false;
    try {
      await this.submit(term, key, opts.phloLimit, (sig, genesis) => {
        opts.onTick?.signed?.(sig, genesis);
        opts.onSubmitted?.(sig, genesis);
        receipt = { sig, genesis };
      });
    } catch (e) {
      if (!(e instanceof Unconfirmed) || !receipt) throw e;
      unconfirmed = true;
    }
    if (!receipt) throw new NodeError("No signed deploy receipt was made.");
    opts.onTick?.(unconfirmed ? "unconfirmed" : "submitted");
    return new RNode(this.url, receipt.genesis).outcome(receipt.sig, {
      onTick: opts.onTick,
      timeoutMs: unconfirmed ? 120_000 : undefined,
      unconfirmed,
    });
  }

  /** REV balance of an address, in dust (1 REV = 10^8). */
  async balance(addr: string): Promise<number | null> {
    // The native channel's classic getBalance(address): the one shape every
    // build answers (spec/API-SCHEMA.md, rho:rchain:revVault). findOrCreate
    // changed on newer builds to take a deployer id, which a read cannot supply.
    const term = `new return, revVault(\`rho:rchain:revVault\`), ret in {
  revVault!("getBalance", ${JSON.stringify(addr)}, *ret) |
  for (@b <- ret) { return!(b) }
}`;
    let v: RhoValue[];
    try { v = await this.explore(term); } catch { return null; } // couldn't ask: unknown
    // An address that has never received REV has no vault yet, so the read
    // answers nothing — that is a balance of 0, not an unknown one.
    return typeof v[0] === "number" ? v[0] : 0;
  }

  /** Ask a dev node's native faucet for test REV (only on --dev-mode nodes with a deployer key). */
  async faucet(addr: string): Promise<string> {
    const r = await this.post("/api/faucet", { address: addr });
    return typeof r === "string" ? r : JSON.stringify(r);
  }
}
