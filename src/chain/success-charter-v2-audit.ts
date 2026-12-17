// Read-only diagnostic for an authenticated v2 charter and caller-pinned
// observations. The caller owns provenance of the snapshots; comparing their
// identifiers is not proof of membership at opening, settlement, or finality.
import { proposalId } from "./success-charter.js";
import { readRhoGovCharterPolicyV2 } from "./success-charter-v2.js";

type RecordValue = Record<string, unknown>;
type Choice = "approve" | "reject" | "abstain";
type Snapshot = { genesisHash: string; blockHash: string; groupUri: string; issueUri: string };
export interface CharterV2AuditInput {
  expected: { groupId: string; charterHash: string };
  observation: unknown; // raw reference for callers without pinned evidence
  snapshot?: Snapshot; // expected chain, block and selected contract URIs
  issueEvidence?: unknown; // trusted pinned Issue/4 response envelope, including the record
  artifact?: unknown;
  walletEvidence?: unknown; // explicit Group/4 members with group and snapshot binding
  native?: unknown; // native observation with group, proposal and snapshot binding
}

const hex = /^[a-f0-9]{64}$/;
const uri = /^rho:id:[a-z0-9]+$/;
const record = (value: unknown, label: string): RecordValue => {
  if (typeof value !== "object" || value === null || Object.getPrototypeOf(value) !== Object.prototype)
    throw new Error("invalid " + label);
  return value as RecordValue;
};
function checkSnapshot(value: RecordValue, snapshot: Snapshot, groupId: string, label: string) {
  if (value.genesisHash !== snapshot.genesisHash || value.blockHash !== snapshot.blockHash
      || value.groupId !== groupId) throw new Error(label + " snapshot mismatch");
  if (value.groupUri !== snapshot.groupUri || value.issueUri !== snapshot.issueUri)
    throw new Error(label + " contract selector mismatch");
}
function ballots(value: unknown, roll: Set<string>) {
  const result = new Map<string, Choice>();
  for (const [addr, ballot] of Object.entries(record(value, "charter ballot map"))) {
    if (!roll.has(addr) || !Array.isArray(ballot) || ballot.length !== 1
        || !Object.hasOwn(ballot, 0)) throw new Error("invalid charter ballot");
    const choice: unknown = ballot[0];
    if (choice !== "approve" && choice !== "reject" && choice !== "abstain")
      throw new Error("invalid charter ballot");
    result.set(addr, choice);
  }
  return result;
}

// Requires caller-supplied snapshot provenance. This diagnostic does not
// independently prove the selected Group/4 or Issue/4 contract identity.
export function auditRhoGovCharterPolicyV2(input: CharterV2AuditInput) {
  const { observation, expected, snapshot, artifact, walletEvidence, issueEvidence } = input;
  // Never use the rule present in a naked reference. Validate/bind the
  // observation itself but do not inspect ballots or weights at this stage.
  if (artifact == null || walletEvidence == null || snapshot == null || issueEvidence == null) {
    const reference = readRhoGovCharterPolicyV2(observation, null, expected, []);
    return { ...reference, diagnostic: null, reason: "signed artifact and bound wallet evidence required" } as const;
  }
  if (!hex.test(snapshot.genesisHash) || !hex.test(snapshot.blockHash) ||
      !uri.test(snapshot.groupUri) || !uri.test(snapshot.issueUri))
    throw new Error("invalid charter audit snapshot");
  const issue = record(issueEvidence, "pinned Issue evidence");
  checkSnapshot(issue, snapshot, expected.groupId, "issue");
  if (issue.proposalId !== proposalId(expected.charterHash))
    throw new Error("issue proposal mismatch");
  const observed = record(issue.value, "v2 charter observation");
  const wallets = record(walletEvidence, "wallet evidence");
  checkSnapshot(wallets, snapshot, expected.groupId, "wallet");
  if (!Array.isArray(wallets.members) || !wallets.members.length)
    throw new Error("independent group members required");
  const seen = new Set<string>();
  const members = wallets.members.map((value: unknown) => {
    const member = record(value, "wallet member");
    if (typeof member.addr !== "string" || !member.addr || seen.has(member.addr)
        || (member.role !== "admin" && member.role !== "member"))
      throw new Error("invalid or duplicate wallet member");
    seen.add(member.addr);
    return { addr: member.addr, role: member.role };
  });
  const verified = readRhoGovCharterPolicyV2(observed, artifact, expected, members);
  if (!verified.ruleVerified || !("rule" in verified) || !verified.rule)
    throw new Error("charter rule is unverified");
  const base = { status: "pending", charterHash: verified.charterHash, ruleVerified: true, rule: verified.rule } as const;
  if (observed.status !== "closed")
    return { ...base, diagnostic: null, reason: "closed charter observation required" } as const;
  const native = input.native;
  if (native == null)
    return { ...base, diagnostic: null, reason: "bound native tally observation required" } as const;
  const tally = record(native, "native charter tally");
  checkSnapshot(tally, snapshot, expected.groupId, "native");
  if (tally.proposalId !== proposalId(expected.charterHash) || tally.mode !== "approval")
    throw new Error("native proposal or mode mismatch");
  // The authenticated reader above has validated the exact committed roll.
  const roll = new Set(observed.voters as string[]);
  const captured = ballots(observed.ballots, roll);
  const nativeBallots = ballots(tally.ballots, roll);
  if (captured.size !== nativeBallots.size || [...captured].some(([v,c]) => nativeBallots.get(v) !== c))
    throw new Error("native ballot snapshot mismatch");
  const weights = record(tally.weights, "native weights");
  if (Object.keys(weights).length !== captured.size) throw new Error("native weight snapshot mismatch");
  let yes = 0n, no = 0n, abstained = false;
  for (const [addr, choice] of captured) {
    const weight = weights[addr];
    if (!Object.hasOwn(weights, addr) || typeof weight !== "number" || !Number.isSafeInteger(weight) || weight < 0)
      throw new Error("invalid native weight");
    if (choice === "approve") yes += BigInt(weight);
    else if (choice === "reject") no += BigInt(weight);
    else abstained = true;
  }
  const counts = { cast: captured.size, eligible: roll.size };
  if (abstained)
    return { ...base, diagnostic: { ...counts, finding: "indeterminate", reason: "abstention semantics not settled" } } as const;
  if (yes === no)
    return { ...base, diagnostic: { ...counts, finding: "indeterminate", reason: "no unique weighted winner" } } as const;
  if (tally.winner !== (yes > no ? "approve" : "reject")) throw new Error("native winner contradicts weighted ballots");
  if (verified.rule.id === "majority-with-quorum") {
    const q = verified.rule.settings.quorum;
    if (!q) throw new Error("missing committed quorum");
    const actual = BigInt(captured.size) * BigInt(q.denominator);
    const threshold = BigInt(roll.size) * BigInt(q.numerator);
    if (actual === threshold)
      return { ...base, diagnostic: { ...counts, finding: "indeterminate", reason: "quorum equality not settled" } } as const;
    if (actual < threshold)
      return { ...base, diagnostic: { ...counts, finding: "no-quorum" } } as const;
  } else if (verified.rule.id !== "simple-majority") {
    throw new Error("unsupported committed audit rule");
  }
  return { ...base, diagnostic: { ...counts, finding: yes > no ? "majority" : "no-majority" } } as const;
}
