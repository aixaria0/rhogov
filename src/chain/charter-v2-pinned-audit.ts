// Read-only V2 audit adapter. No submit, signing, fallback, tip selection or stored verdict.
import { standingProgram, q } from "./gov.js";
import { RNode, type PinnedExplore } from "./node.js";
import { readProgram } from "./rgov-core.js";
import { observeCharterV2Issue } from "./charter-protocol-v2.js";
import { auditRhoGovCharterPolicyV2 } from "./success-charter-v2-audit.js";
import { inspectRhoGovV2ForPreview } from "./success-charter-v2.js";
import { proposalId } from "./success-charter.js";

export interface RhoGovCharterAuditSelection {
  nodeUrl: string;
  networkId: string;
  shardId: string;
  genesisHash: string;
  blockHash: string;
  groupUri: string;
  issueUri: string;
  groupId: string;
  charterHash: string;
}

type DataRecord = Record<string, unknown>;
const hash = /^[a-f0-9]{64}$/;
const uri = /^rho:id:[a-z0-9]+$/;

function record(value: unknown, label: string): DataRecord {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error("Invalid " + label);
  }
  return value as DataRecord;
}

function selected(input: RhoGovCharterAuditSelection) {
  const {
    nodeUrl, networkId, shardId, genesisHash, blockHash, groupUri, issueUri, groupId, charterHash,
  } = input;
  if ([nodeUrl, networkId, shardId, genesisHash, blockHash, groupUri, issueUri, groupId, charterHash]
      .some(s => typeof s !== "string" || !s || s !== s.trim()) ||
      ![genesisHash, blockHash, charterHash].every(x => hash.test(x)) ||
      !uri.test(groupUri) || !uri.test(issueUri) || groupUri === issueUri) {
    throw new Error("Invalid pinned charter audit selection");
  }
  const url = new URL(nodeUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || url.port === "40405") {
    throw new Error("Invalid pinned charter audit node URL");
  }
  return Object.freeze({
    nodeUrl: url.href.replace(/\/+$/, ""), networkId, shardId, genesisHash, blockHash,
    groupUri, issueUri, groupId, charterHash,
  });
}

type Selection = ReturnType<typeof selected>;

async function strictIdentityJson(base: string, path: "/api/status" | "/api/v1/shards") {
  const response = await fetch(base + path, {
    method: "GET", credentials: "omit", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Pinned charter audit chain identity unavailable");
  return record(await response.json(), "chain identity response");
}

async function verifySelectedChain(t: Selection): Promise<void> {
  const status = await strictIdentityJson(t.nodeUrl, "/api/status");
  if (status.networkId !== t.networkId || status.shardId !== t.shardId ||
      (status.genesisHash !== undefined && status.genesisHash !== t.genesisHash)) {
    throw new Error("Pinned charter audit network, shard or genesis mismatch");
  }
  const topology = await strictIdentityJson(t.nodeUrl, "/api/v1/shards");
  if (topology.primaryShard !== t.shardId || !Array.isArray(topology.shards)) {
    throw new Error("Pinned charter audit requires the selected primary shard");
  }
  const matches = topology.shards.map(row => record(row, "shard identity"))
    .filter(row => row.shardId === t.shardId);
  if (matches.length !== 1 || matches[0].primary !== true || matches[0].genesisHash !== t.genesisHash) {
    throw new Error("Pinned charter audit genesis is missing, ambiguous or different");
  }
}

function oneValue(reply: PinnedExplore, blockHash: string, label: string): unknown {
  if (reply.observedBlockHash !== blockHash || reply.readAt !== "pinned-block-post-state") {
    throw new Error("Pinned charter audit block mismatch");
  }
  if (!Array.isArray(reply.values) || reply.values.length > 1) {
    throw new Error("Expected one pinned " + label + " result");
  }
  return reply.values[0] ?? null;
}

function groupMembers(raw: unknown, groupId: string) {
  const group = record(raw, "pinned Group/4 result");
  if (Object.hasOwn(group, "id") && group.id !== groupId) {
    throw new Error("Pinned charter audit group identifier mismatch");
  }
  const members = record(group.members, "Group/4 membership");
  const admins = record(group.admins, "Group/4 admins");
  if (Object.entries(admins).some(([addr, marker]) => marker !== true || !Object.hasOwn(members, addr))) {
    throw new Error("Pinned charter audit admin set mismatch");
  }
  return Object.entries(members).map(([addr, value]) => {
    const role = record(value, "Group/4 member").role;
    const admin = Object.hasOwn(admins, addr);
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(addr) || (role !== "admin" && role !== "member") ||
        admin !== (role === "admin")) {
      throw new Error("Pinned charter audit member role mismatch");
    }
    return { addr, role };
  });
}

// Group/4 sends these same snapshot facts to its native standing query:
// issue delegations override standing delegations; ratings/censures are nested
// maps expanded into edges. Verify the domain, never recalculate native weights.
function standingInputsStayOnRoll(group: DataRecord, issueId: string, voters: string[]): boolean {
  const roll = new Set(voters);
  const admins = record(group.admins, "Group/4 standing admins");
  if (Object.keys(admins).some(addr => !roll.has(addr))) return false;
  const standing = record(group.deleg, "Group/4 standing delegations");
  const issues = record(group.topic, "Group/4 issue delegations");
  const issue = Object.hasOwn(issues, issueId) ?
    record(issues[issueId], "Group/4 selected issue delegations") : {};
  for (const [from, to] of Object.entries({ ...standing, ...issue })) {
    if (typeof to !== "string" || !roll.has(from) || !roll.has(to)) return false;
  }
  for (const key of ["ratings", "censures"] as const) {
    const book = record(group[key], "Group/4 " + key);
    for (const [from, targets] of Object.entries(book)) {
      for (const to of Object.keys(record(targets, "Group/4 " + key + " row"))) {
        if (!roll.has(from) || !roll.has(to)) return false;
      }
    }
  }
  return true;
}

/** Selected primary genesis plus echoed post-state, not an opening/finality/contract proof. */
export async function readRhoGovCharterAuditAt(
  input: RhoGovCharterAuditSelection,
  signedArtifact?: unknown,
) {
  const t = selected(input);
  const expected = { groupId: t.groupId, charterHash: t.charterHash };
  const id = proposalId(t.charterHash);
  // Snapshot and rehash before awaiting any source. Do not derive the target from the artifact.
  const artifact = signedArtifact == null ? null : inspectRhoGovV2ForPreview(signedArtifact);
  if (artifact && (artifact.charterHash !== t.charterHash || artifact.group.id !== t.groupId)) {
    throw new Error("Captured charter artifact belongs to a different selected proposal");
  }

  await verifySelectedChain(t);
  const node = new RNode(t.nodeUrl);
  const snapshot = { genesisHash: t.genesisHash, blockHash: t.blockHash, groupUri: t.groupUri, issueUri: t.issueUri };
  const scope = { ...snapshot, groupId: t.groupId };
  const issueScope = { ...scope, proposalId: id };
  const evidence = {
    provenance: "node-reported-pinned-post-state",
    observedBlockHash: t.blockHash,
    openingEvidence: "unverified",
    contractIdentityEvidence: "unverified",
    settlementEvidence: "unverified",
    finalityEvidence: "unverified",
  } as const;
  async function finish<T>(value: T) {
    await verifySelectedChain(t);
    return { ...value, ...evidence };
  }

  const issueValue = oneValue(
    await node.explorePinnedAt(readProgram(t.issueUri, "issueOf", [q(id)]), t.blockHash), t.blockHash, "Issue/4",
  );
  if (issueValue === null) {
    return finish({
      status: "pending", ruleVerified: false, diagnostic: null, charterHash: t.charterHash,
      reason: "selected Issue/4 proposal was not observed at this block",
    } as const);
  }

  const raw = record(issueValue, "pinned Issue/4 result");
  // Strictly checks version, raw roll markers, committed roll, options, selector and id.
  // Do not use toIssue: it coerces options, ballot choices and absent rollLog.
  observeCharterV2Issue(raw, { proposalId: id, groupId: t.groupId });
  const observation = {
    id, gid: raw.gid, title: raw.title, mode: raw.mode, status: raw.status, options: raw.options,
    voters: Object.keys(record(raw.voters, "Issue/4 voters")),
    guests: Object.keys(record(raw.guests, "Issue/4 guests")),
    ...(Object.hasOwn(raw, "rollLog") ? { rollLog: raw.rollLog } : {}),
    ballots: raw.ballots,
  };
  if (!artifact) {
    return finish(auditRhoGovCharterPolicyV2({ expected, observation }));
  }

  const group = oneValue(
    await node.explorePinnedAt(readProgram(t.groupUri, "groupOf", [q(t.groupId)]), t.blockHash),
    t.blockHash, "Group/4",
  );
  if (group === null) {
    return finish({
      ...auditRhoGovCharterPolicyV2({ expected, observation }),
      reason: "selected Group/4 membership was not observed at this block",
    });
  }

  const rawGroup = record(group, "pinned Group/4 result");
  const walletEvidence = { ...scope, members: groupMembers(rawGroup, t.groupId) };
  const issueEvidence = { ...issueScope, value: observation };
  const auditInput = { expected, observation, artifact, snapshot, walletEvidence, issueEvidence };
  // Authenticate the exact archive reference/wallets before requesting native standing.
  const policy = auditRhoGovCharterPolicyV2(auditInput);
  if (raw.status !== "closed") return finish(policy);
  if (!standingInputsStayOnRoll(rawGroup, id, observation.voters)) {
    return finish({ ...policy, reason: "native standing inputs extend outside the committed electorate" });
  }

  const result = oneValue(
    await node.explorePinnedAt(standingProgram(t.groupUri, t.groupId, t.issueUri, id), t.blockHash),
    t.blockHash, "native standing",
  );
  if (result === null) {
    return finish({ ...policy, reason: "native standing did not return an observation at this block" });
  }
  const native = record(result, "pinned native standing result");
  if (!Object.hasOwn(native, "weights") || native.weights == null) {
    return finish({ ...policy, reason: "native standing did not return voter weights at this block" });
  }
  return finish(auditRhoGovCharterPolicyV2({
    ...auditInput,
    native: { ...issueScope, weights: native.weights, winner: native.winner, ballots: native.ballots, mode: native.mode },
  }));
}
