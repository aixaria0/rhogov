// Strict read-only adapter for hash-ballot proposals. All reads use the same
// explicit finalized post-state hash; no unfinalized fallback or local trust math.
import { RNode, type RhoValue } from "./node";
import { q, standingProgram, ballotsLiteral, toGroup, toIssue, type Community } from "./gov";
import { readProgram } from "./rgov-core.js";
import { chamberPower, isCouncilId, isChamberOf, weightsIssueId } from "./council";
import { evaluateWikiMerge, type MergeSnapshot, type MergeVerdict } from "./wiki-gates";

const hex = /^[0-9a-f]{64}$/;
function map(v: unknown): Record<string, any> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Expected evidence map");
  return v as Record<string, any>;
}
function strings(v: unknown): string[] {
  if (!Array.isArray(v) || v.some(x => typeof x !== "string")) throw new Error("Expected evidence string list");
  return v;
}
function ballots(v: unknown): Record<string, string[]> {
  return Object.fromEntries(Object.entries(map(v)).map(([k, b]) => [k, strings(b)]));
}
function safeId(id: string) {
  if (!/^[a-zA-Z0-9._~:-]+$/.test(id)) throw new Error("Unsupported evidence identifier");
  return id;
}
export interface WikiNativeEvidence {
  blockHash: string;
  finalized: boolean;
  issueId: string;
  snapshot: MergeSnapshot;
  verdict: MergeVerdict;
}
/** Only the supermajority rule is connected in this slice. Other rules need
 * authenticated objection/proxy/time facts. A caller must not interpret this
 * block-scoped advisory result as finalized or as a record authorization. */
export async function readWikiSupermajority(c: Community, iid: string, node = new RNode(c.node, c.chain)): Promise<WikiNativeEvidence> {
  const blockHash = await node.evidenceAnchor();
  const read = async (uri: string, verb: string, args: string[] = []) => {
    const r = await node.exploreAt(readProgram(uri, verb, args), blockHash);
    if (r.length !== 1) throw new Error("Ambiguous pinned evidence response");
    return r[0];
  };
  const raw = map(await read(c.issue, "issueOf", [q(safeId(iid))]));
  if (raw.mode !== "approval" || raw.status !== "open") throw new Error("Expected open approval issue");
  const issue = toIssue(iid, raw as RhoValue)!;
  const candidates = strings(raw.options);
  if (candidates.length < 2 || new Set(candidates).size !== candidates.length || candidates.some(h => !hex.test(h)))
    throw new Error("Expected distinct document hash options");
  const cid = safeId(issue.gid);
  const roll = Object.keys(map(raw.voters)).sort();
  const allVotes = ballots(raw.ballots);
  if (Object.values(allVotes).some(b => b.some(h => !candidates.includes(h)))) throw new Error("Ballot refers to unknown document hash");
  const ids = strings(await read(c.group, "groups"));
  if (!ids.includes(cid) || new Set(ids).size !== ids.length) throw new Error("Missing or ambiguous group");
  const group = async (id: string) => {
    const g = map(await read(c.group, "groupOf", [q(safeId(id))]));
    map(g.members);
    return toGroup(id, g as RhoValue)!;
  };
  const parent = await group(cid);
  const members = new Set(parent.members.map(m => m.addr));
  const departed = roll.filter(v => !members.has(v));
  const activeRoll = roll.filter(v => members.has(v));
  if (!activeRoll.length || Object.keys(allVotes).some(v => !roll.includes(v)))
    throw new Error("Roll or ballots are outside current membership");
  const votes = Object.fromEntries(Object.entries(allVotes).filter(([v]) => activeRoll.includes(v)));
  const chamberIds = isCouncilId(cid) ? ids.filter(id => isChamberOf(cid, id)).sort() : [cid];
  if (!chamberIds.length) throw new Error("Missing stakeholder chambers");
  let powers: Record<string, number> = { [cid]: 1 };
  if (isCouncilId(cid)) {
    const w = map(await read(c.issue, "issueOf", [q(weightsIssueId(cid))]));
    if (w.gid !== cid || w.mode !== "estimate") throw new Error("Invalid chamber estimate issue");
    ballots(w.ballots);
    const power = chamberPower(chamberIds, toIssue(weightsIssueId(cid), w as RhoValue));
    // Use unnormalized median powers to avoid a second normalization of rounded
    // shares; equivalent mathematically to the existing council convention.
    powers = Object.values(power.median).some(n => n > 0) ? power.median : Object.fromEntries(chamberIds.map(id => [id, 1]));
  }
  const chambers = await Promise.all(chamberIds.map(async id => {
    const g = id === cid ? parent : await group(id);
    const ms = new Set(g.members.map(m => m.addr));
    const scoped = Object.fromEntries(Object.entries(votes).filter(([v]) => ms.has(v)));
    const r = await node.exploreAt(standingProgram(c.group, id, c.issue, iid, ballotsLiteral(scoped)), blockHash);
    if (r.length !== 1) throw new Error("Ambiguous native response");
    const out = map(r[0]);
    const nativeBallots = ballots(out.ballots);
    const weights = map(out.weights) as Record<string, number>;
    if (out.mode !== "approval" || Object.keys(nativeBallots).length !== Object.keys(scoped).length ||
        Object.entries(scoped).some(([v,b]) => !Object.hasOwn(nativeBallots,v) || JSON.stringify([...new Set(b)].sort()) !== JSON.stringify([...new Set(nativeBallots[v])].sort())) ||
        Object.keys(scoped).some(v => !Object.hasOwn(weights,v)) ||
        Object.entries(weights).some(([v,w]) => !ms.has(v) || !activeRoll.includes(v) || typeof w !== "number" || !Number.isFinite(w) || w < 0))
      throw new Error("Native outcome does not match pinned ballots");
    return { id, power: powers[id], outcome: { weights, ballots: nativeBallots } };
  }));
  const record = map(raw.results);
  const ownRecord = record[issue.by];
  const hold = !!ownRecord && typeof ownRecord === "object" && ownRecord.hold === true;
  const snapshot: MergeSnapshot = { candidates, eligible: activeRoll, ballots: votes, chambers, objections: [], asOf: 0, hold, complete: true };
  const verdict = evaluateWikiMerge({ kind: "supermajority", chamberQuorum: true }, snapshot);
  verdict.excluded = departed;
  return { blockHash, finalized: true, issueId: iid, snapshot, verdict };
}
