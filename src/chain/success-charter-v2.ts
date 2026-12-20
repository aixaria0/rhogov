// RhoGov v2 consumer only. No submit or status promotion is exposed here.
import {
  charterReferenceV2, readCharterReferenceV2, snapshotCharterV2Artifact,
} from "./charter-protocol-v2.js";
import { proposalId, verifyCharterSignatures, type CharterWalletEnvelope } from "./success-charter.js";

type RecordValue = Record<string, unknown>;
type ChainMember = { addr: string; role: string };
const record = (v: unknown): RecordValue => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("invalid charter object");
  return v as RecordValue;
};
const str = (v: unknown, required = true): string => {
  if (typeof v !== "string" || (required && !v.trim())) throw new Error("invalid charter text");
  return v.trim();
};
const list = (v: unknown, required = true): unknown[] => {
  if (!Array.isArray(v) || (required && !v.length)) throw new Error("invalid charter list");
  return v;
};
const opt = (o: RecordValue, k: string) =>
  Object.hasOwn(o, k) ? { [k]: str(o[k], false) } : {};

// Match QuantumOS's legacy body projection; the v2 codec rejects a signed
// body whose canonical bytes differ from the projection. No v1 reader change.
export function projectRhoGovLegacyCharter(value: unknown): RecordValue {
  const b = record(value);
  if ((b.schema !== undefined && b.schema !== "success-charter/1")
      || (b.version !== undefined && b.version !== 1)) throw new Error("invalid legacy charter projection");
  const group = record(b.group);
  if (typeof b.ratifiedAtSeq !== "number" || !Number.isSafeInteger(b.ratifiedAtSeq) || b.ratifiedAtSeq < 0)
    throw new Error("invalid charter sequence");
  const projected = {
    schema: "success-charter/1", version: 1,
    group: { id: str(group.id), name: str(group.name), ...opt(group, "uri") },
    objectives: list(b.objectives).map(value => {
      const o = record(value);
      return { id: str(o.id), title: str(o.title), keyResults: list(o.keyResults, false).map(k => str(k, false)), ...opt(o, "owner") };
    }),
    decisions: list(b.decisions).map(value => {
      const d = record(value);
      return { issueId: str(d.issueId), result: str(d.result), ...opt(d, "pollId"), ...opt(d, "lemmaHash"),
        ...(Object.hasOwn(d, "quorum") ? { quorum: record(d.quorum) } : {}) };
    }),
    members: list(b.members).map(value => {
      const m = record(value);
      if (Object.hasOwn(m, "signature") || (m.role !== "admin" && m.role !== "member"))
        throw new Error("invalid charter member");
      return { anchor: str(m.anchor), role: m.role };
    }),
    ratifiedAtSeq: b.ratifiedAtSeq, proposer: str(b.proposer),
  };
  if (/cap:room:|room[_-]?cap|"personal[_-]?(?:goals?|notes?|habits?)"\s*:/i.test(JSON.stringify(projected)))
    throw new Error("raw room capability or personal-state field is forbidden");
  return projected;
}

export function inspectRhoGovV2ForPreview(artifact: unknown) {
  return snapshotCharterV2Artifact(artifact, projectRhoGovLegacyCharter);
}

export function planRhoGovV2Preview(artifact: unknown, chainMembers: ChainMember[]) {
  const a = inspectRhoGovV2ForPreview(artifact);
  verifyRhoGovV2Wallets(a, a.charterHash, chainMembers);
  const voters = Object.freeze(chainMembers.map(m => m.addr).sort());
  const { reference, title } = charterReferenceV2(a, voters, projectRhoGovLegacyCharter);
  return Object.freeze({ status: "preview" as const, proposalId: proposalId(a.charterHash),
    charterHash: a.charterHash, groupId: a.group.id, rule: a.charterRule, voters,
    title, locator: reference.locator });
}

function verifyRhoGovV2Wallets(value: unknown, hash: string, chainMembers: ChainMember[]): true {
  const a = record(value);
  if (a.charterHash !== hash || !Array.isArray(a.signatures)
      || a.signatures.some(s => typeof s !== "string"))
    throw new Error("invalid wallet authorization envelope");
  const b = projectRhoGovLegacyCharter({ ...a, schema: "success-charter/1", version: 1 });
  verifyCharterSignatures({
    charterHash: hash, members: b.members as CharterWalletEnvelope["members"], signatures: a.signatures,
  }, chainMembers);
  return true;
}

export function readRhoGovCharterPolicyV2(
  observation: unknown, artifact: unknown, expected: { groupId: string; charterHash: string },
  chainMembers: ChainMember[],
) {
  const observed = record(observation);
  if (observed.id !== proposalId(expected.charterHash) || observed.gid !== expected.groupId)
    throw new Error("unexpected charter proposal or group");
  if (artifact != null) {
    const a = record(artifact);
    if (a.charterHash !== expected.charterHash || record(a.group).id !== expected.groupId)
      throw new Error("unexpected charter artifact hash or group");
  }
  const result = readCharterReferenceV2(
    observed, artifact, projectRhoGovLegacyCharter,
    (value: unknown): true => verifyRhoGovV2Wallets(value, expected.charterHash, chainMembers),
  );
  if (result.charterHash !== expected.charterHash || result.status !== "pending")
    throw new Error("unexpected charter reference result");
  return result;
}
