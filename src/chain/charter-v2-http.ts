// Opt-in D-1 HTTP transport. A release pin is a prerequisite, not discovered
// from an incoming node response. No endpoint is configured by this module.
import {
  handoffRhoGovCharterV2, inspectRhoGovCharterV2Handoff,
  type V2ReadAdapter, type V2SendAdapter, type V2Target,
} from "./charter-v2-handoff.js";
import type { CharterV2JournalEnvironment, CharterV2SignedReceipt } from "./charter-v2-journal.js";
import type { Tick } from "./node.js";

type ReadRequest = Parameters<V2ReadAdapter["read"]>[0];
type Observed = Awaited<ReturnType<V2ReadAdapter["read"]>>;
type Input = Parameters<typeof handoffRhoGovCharterV2>[0];
type Data = Record<string, unknown>;
export type ReviewedD1CharterRelease = Readonly<{
  target: V2Target;
  sourceCommit: string;
  contractDigest: string;
}>;
export type ReviewedD1CharterOptions = Readonly<{
  // Must come from an independently authenticated release selection. Merely
  // presenting two well-formed digests does not authenticate a caller.
  release: ReviewedD1CharterRelease;
  currentTarget: () => V2Target | null;
  fetcher?: typeof fetch;
}>;

const hash = /^[a-f0-9]{64}$/;
const selector = /^[A-Za-z0-9_-]{1,128}$/;
const uri = /^rho:id:[a-z0-9]+$/;
const q = (s: string) => JSON.stringify(s);
const fields = ["origin", "networkId", "shardId", "genesisHash", "build", "groupUri", "issueUri"] as const;
const eq = (a: V2Target | null, b: V2Target) => !!a && fields.every(k => a[k] === b[k]);
const record = (x: unknown, label: string): Data => {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw new Error("Invalid D-1 " + label);
  return x as Data;
};
const positive = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x > 0;
const strictHash = (x: unknown): x is string => typeof x === "string" && hash.test(x);
function pin(release: ReviewedD1CharterRelease): V2Target {
  const t = release.target;
  const origin = new URL(t.origin);
  if (origin.protocol !== "https:" || origin.origin !== t.origin || origin.username || origin.password
      || !fields.every(k => typeof t[k] === "string" && t[k].trim() !== "") || !strictHash(t.genesisHash)
      || !/^\/[A-Za-z0-9._/-]+$/.test(t.shardId) || !uri.test(t.groupUri) || !uri.test(t.issueUri)
      || t.groupUri === t.issueUri || !/^[a-f0-9]{40}$/.test(release.sourceCommit)
      || !strictHash(release.contractDigest)) throw new Error("Invalid independently reviewed D-1 release pin");
  return Object.freeze({ ...t });
}

// The node's first-private-name reply has an application-level presence tag.
// Missing facet, dropped result, timeouts and empty output NEVER mean absent.
function taggedRead(address: string, method: "groupOf" | "issueOf", id: string) {
  return `new answer, lookup(\`rho:registry:lookup\`), stored, ret in {
  lookup!(\`${address}\`, *stored) |
  for (@entry <- stored) {
    new capsCh in {
      match entry { (_, c) => { capsCh!(c) } c => { capsCh!(c) } } |
      for (@caps <- capsCh) {
        match caps {
          {"read": found, ..._} => {
            @found!(${q(method)}, [${q(id)}], *ret) |
            for (@value <- ret) {
              match value {
                Nil => { answer!(("charter-v2-read", ${q(id)}, false)) }
                item => { answer!(("charter-v2-read", ${q(id)}, true, item)) }
              }
            }
          }
          _ => { answer!(("charter-v2-read-unavailable", ${q(id)})) }
        }
      }
    }
  }
}`;
}

function decodeWire(value: unknown, depth = 0): unknown {
  if (depth > 48) throw new Error("D-1 read expression too deeply nested");
  const tagged = Object.entries(record(value, "read expression"));
  if (tagged.length !== 1) throw new Error("Ambiguous D-1 read expression");
  const [type, envelope] = tagged[0];
  const wrapper = record(envelope, "read data wrapper");
  if (Object.keys(wrapper).length !== 1 || !Object.hasOwn(wrapper, "data"))
    throw new Error("Unsupported D-1 read expression version");
  const v = wrapper.data;
  if (type === "ExprString" || type === "ExprUri") { if (typeof v === "string") return v; }
  else if (type === "ExprBool") { if (typeof v === "boolean") return v; }
  else if (type === "ExprInt") { if (typeof v === "number" && Number.isSafeInteger(v)) return v; }
  else if (type === "ExprBytes") { if (typeof v === "string" && /^(?:[a-f0-9]{2})*$/i.test(v)) return "0x" + v; }
  else if (["ExprList","ExprSet","ExprTuple"].includes(type)) {
    if (Array.isArray(v)) return v.map(x => decodeWire(x, depth + 1));
  } else if (type === "ExprMap") {
    return Object.fromEntries(Object.entries(record(v, "map data"))
      .map(([k, x]) => [k, decodeWire(x, depth + 1)]));
  }
  throw new Error("Unsupported D-1 read expression");
}
function groupMembers(raw: unknown, groupId: string): Observed["group"] {
  const group = record(raw, "Group/4");
  if (Object.hasOwn(group, "id") && group.id !== groupId) throw new Error("Group/4 id mismatch");
  const members = record(group.members, "Group/4 members");
  const admins = record(group.admins, "Group/4 admins");
  if (Object.entries(admins).some(([id, marker]) => marker !== true || !Object.hasOwn(members, id)))
    throw new Error("Group/4 administrator set mismatch");
  return { id: groupId, members: Object.entries(members).map(([addr, v]) => {
    const role = record(v, "Group/4 member").role;
    if (!selector.test(addr) || (role !== "admin" && role !== "member") || Object.hasOwn(admins, addr) !== (role === "admin"))
      throw new Error("Group/4 member proof mismatch");
    return { addr, role };
  }) };
}

function blockAt(raw: unknown, height: number) {
  if (!Array.isArray(raw) || raw.length !== 1) throw new Error("D-1 block unavailable or ambiguous");
  const b = record(raw[0], "block");
  if (b.blockNumber !== height || !strictHash(b.blockHash)) throw new Error("D-1 block identity mismatch");
  return b.blockHash;
}

type Located = Observed & { observedBlockHash: string; observedBlockNumber: number };
function transport(options: ReviewedD1CharterOptions): Omit<V2SendAdapter, "read"> & { read: (req: ReadRequest) => Promise<Located> } {
  const t = pin(options.release), fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
  function selected(requested: V2Target = t) {
    if (!eq(t, requested) || !eq(options.currentTarget(), t)) throw new Error("D-1 active target changed");
  }
  async function request(path: string, body?: unknown): Promise<unknown> {
    selected(); // also immediately before the sole POST
    const url = new URL(path, t.origin);
    if (url.origin !== t.origin) throw new Error("Invalid D-1 HTTP destination");
    const res = await fetcher(url, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
      cache: "no-store", signal: AbortSignal.timeout(12_000),
    });
    if (res.status !== 200 || res.redirected || res.url !== url.href
        || !/^application\/json(?:\s*;|$)/i.test(res.headers.get("Content-Type") ?? ""))
      throw new Error("Unexpected D-1 HTTP response for " + path);
    return res.json();
  }
  async function chain() {
    const status = record(await request("/api/status"), "status");
    const version = record(status.version, "node version");
    if (status.networkId !== t.networkId || status.shardId !== t.shardId || version.node !== t.build
        || !positive(status.latestBlockNumber) || !positive(status.minPhloPrice)
        || typeof status.acceptsDeploys !== "boolean" || status.syncPhase !== "running")
      throw new Error("D-1 status does not match the reviewed release");
    const topology = record(await request("/api/v1/shards"), "topology");
    if (topology.primaryShard !== t.shardId || !Array.isArray(topology.shards)
        || topology.shardCount !== topology.shards.length)
      throw new Error("D-1 primary shard mismatch");
    const shards = topology.shards.map(x => record(x, "shard"));
    const matches = shards.filter(x => x.shardId === t.shardId);
    if (matches.length !== 1 || shards.filter(x => x.primary === true).length !== 1 || matches[0].primary !== true
        || matches[0].genesisHash !== t.genesisHash || matches[0].latestBlockNumber !== status.latestBlockNumber)
      throw new Error("D-1 topology did not prove the primary genesis and height");
    const zero = blockAt(await request("/api/blocks/0/0"), 0);
    if (zero !== t.genesisHash) throw new Error("D-1 block-zero genesis mismatch");
    // Rholo reports one PAST the maximum observed block number in status.
    const number = status.latestBlockNumber - 1;
    const blockHash = number === 0 ? zero : blockAt(await request(`/api/blocks/${number}/${number}`), number);
    return { height: status.latestBlockNumber, minPhloPrice: status.minPhloPrice,
      acceptsDeploys: status.acceptsDeploys, topologyGenesis: t.genesisHash, blockZeroGenesis: zero, blockHash, number };
  }
  async function facet(address: string, method: "groupOf" | "issueOf", id: string, anchor: Awaited<ReturnType<typeof chain>>) {
    const raw = record(await request("/api/explore-deploy-by-block-hash", {
      term: taggedRead(address, method, id), blockHash: anchor.blockHash, usePreStateHash: false,
    }), "explore reply");
    const block = record(raw.block, "explore block");
    if (block.blockHash !== anchor.blockHash || block.blockNumber !== anchor.number
        || raw.replySource !== "firstPrivateName" || !Array.isArray(raw.expr) || raw.expr.length !== 1)
      throw new Error("D-1 explore did not return one pinned facet result");
    const root = record(raw.expr[0], "explore root");
    if (!Object.hasOwn(root, "ExprTuple")) throw new Error("D-1 facet result is not a tagged tuple");
    const value = decodeWire(root);
    if (!Array.isArray(value) || value[0] !== "charter-v2-read" || value[1] !== id)
      throw new Error("D-1 facet result did not bind the selected identifier");
    if (value.length === 3 && value[2] === false) return null;
    if (value.length === 4 && value[2] === true) return record(value[3], "facet data");
    throw new Error("D-1 facet presence is unknown");
  }
  let last: { req: ReadRequest; anchor: Awaited<ReturnType<typeof chain>>; absent: boolean } | null = null;
  let sendTried = false;
  return {
    async read(req) {
      last = null;
      selected(req.target);
      if (!selector.test(req.groupId) || !/^success-charter-[a-f0-9]{64}$/.test(req.proposalId))
        throw new Error("Invalid D-1 charter identifiers");
      const anchor = await chain();
      const group = groupMembers(await facet(t.groupUri, "groupOf", req.groupId, anchor), req.groupId);
      const issue = await facet(t.issueUri, "issueOf", req.proposalId, anchor);
      last = { req, anchor, absent: issue === null };
      return { target: t, signing: "d1", height: anchor.height, minPhloPrice: anchor.minPhloPrice,
        acceptsDeploys: anchor.acceptsDeploys, topologyGenesis: anchor.topologyGenesis,
        blockZeroGenesis: anchor.blockZeroGenesis, group, issue,
        observedBlockHash: anchor.blockHash, observedBlockNumber: anchor.number };
    },
    async sendExactlyOnce(target, receipt) {
      selected(target);
      if (sendTried || !last || !last.absent || receipt.state !== "signed"
          || receipt.proposalId !== last.req.proposalId || receipt.scope.groupId !== last.req.groupId
          || receipt.scope.genesisHash !== t.genesisHash || receipt.scope.shardId !== t.shardId
          || receipt.scope.groupUri !== t.groupUri || receipt.scope.issueUri !== t.issueUri
          || receipt.signed.data.shardId !== t.shardId
          || receipt.signed.data.validAfterBlockNumber !== last.anchor.number)
        throw new Error("D-1 send not tied to this reviewed observation");
      const accepted = last.anchor;
      sendTried = true; // even a failed identity check cannot rearm this instance
      const fresh = await chain();
      if (!fresh.acceptsDeploys || fresh.blockHash !== accepted.blockHash
          || fresh.number !== accepted.number || receipt.signed.data.phloPrice < fresh.minPhloPrice)
        throw new Error("D-1 chain changed after review; no POST performed");
      return request("/api/deploy", receipt.signed);
    },
  };
}

// The public production-callable boundary uses a new, private adapter instance
// per invocation. It cannot call generic RNode/kit.act and contains no UI default.
export function openReviewedRhoGovCharterV2(input: Input, review: NonNullable<Tick["review"]>,
  key: () => string | null, journal: CharterV2JournalEnvironment, options: ReviewedD1CharterOptions) {
  const tick: Tick = Object.assign((_message: string) => {}, { review });
  return handoffRhoGovCharterV2(input, tick, key, journal, transport(options));
}

export function inspectReviewedRhoGovCharterV2(input: Input, receipt: CharterV2SignedReceipt, options: ReviewedD1CharterOptions) {
  // The bridge only receives the read capability; it cannot send or sign.
  const { read } = transport(options);
  return inspectRhoGovCharterV2Handoff(input, receipt, { read });
}

/** Read-only qualification at an independently selected pin, never a send/finality grant. */
export async function attestReviewedRhoGovCharterV2(request: ReadRequest, options: ReviewedD1CharterOptions) {
  const seen = await transport(options).read(request);
  return Object.freeze({
    scope: "same-node-reported-identity-and-pinned-post-state" as const,
    blockHash: seen.observedBlockHash, blockNumber: seen.observedBlockNumber,
    networkId: seen.target.networkId, shardId: seen.target.shardId, genesisHash: seen.target.genesisHash,
    reportedBuild: seen.target.build, acceptsDeploys: seen.acceptsDeploys,
    issuePresence: seen.issue === null ? "absent-at-observed-block" as const : "present-at-observed-block" as const,
  });
}
