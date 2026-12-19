// Advisory document merger rules (#123). No write, clock, network or trust
// calculation here. The caller supplies one identified evidence snapshot.
// Native RhoGov weights are inputs, not recomputed by this module.
export type MergeRule =
  | { kind: "single-approver"; steward: string }
  | { kind: "supermajority"; chamberQuorum?: boolean; threshold?: number }
  | { kind: "no-reasoned-objection"; deadline: number; quorum?: number }
  | { kind: "unanimous"; scope: "members" | "chambers" };

export const DEFAULT_WIKI_RULE: MergeRule = Object.freeze({ kind: "supermajority", chamberQuorum: true, threshold: 0.75 });
export const DEFAULT_CONSENT_QUORUM = 0.5;

export interface MergeChamber {
  id: string;
  power: number;
  // Null means unreadable, never zero support. Weights are the native output
  // over the actual ballots, including resolved liquid delegation.
  outcome: { weights: Record<string, number>; ballots: Record<string, string[]> } | null;
}
export interface MergeSnapshot {
  candidates: string[]; // content hashes, not mutable labels or URLs
  eligible: string[]; // explicit active roll
  ballots: Record<string, string[]>;
  chambers: MergeChamber[];
  // These are verified effective proxies from the adapter, not user claims.
  stewardProxy?: Record<string, string>;
  objections: { member: string; candidate: string; reason: string; withdrawn?: boolean }[];
  // A consensus comparison uses a supplied snapshot time, not Date.now().
  asOf: number;
  hold: boolean;
  complete: boolean;
}
export interface MergeParticipation {
  responded: string[];
  consented: string[];
  objected: string[];
  abstained: string[];
  silent: string[];
}
export interface MergeVerdict {
  passed: boolean;
  winner: string | null;
  scores: Record<string, number>;
  minorities: string[];
  objections: { member: string; candidate: string; reason: string }[];
  participation: MergeParticipation;
  excluded: string[];
  reason: string;
}
const hash = /^[0-9a-f]{64}$/;
const ordered = (xs: string[]) => [...xs].sort();
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const unique = (xs: string[]) => new Set(xs).size === xs.length;
const finite = (n: number) => Number.isFinite(n) && n >= 0;
// Compare the decimal values supplied by the native/snapshot adapter exactly.
// Number scores are display-only; threshold and tie decisions use fractions.
type Fraction = readonly [bigint, bigint];
const zero: Fraction = [0n, 1n];
function gcd(a: bigint, b: bigint): bigint { while (b) [a, b] = [b, a % b]; return a; }
function fraction(n: bigint, d: bigint): Fraction { const g = gcd(n, d); return [n / g, d / g]; }
function decimal(n: number): Fraction {
  const [m, exp = "0"] = n.toString().split("e");
  const [whole, rest = ""] = m.split(".");
  const digits = BigInt(whole + rest);
  const scale = Number(exp) - rest.length;
  return scale >= 0 ? fraction(digits * 10n ** BigInt(scale), 1n) : fraction(digits, 10n ** BigInt(-scale));
}
const plus = (a: Fraction, b: Fraction) => fraction(a[0]*b[1]+b[0]*a[1],a[1]*b[1]);
const times = (a: Fraction, b: Fraction) => fraction(a[0]*b[0],a[1]*b[1]);
const divide = (a: Fraction, b: Fraction) => fraction(a[0]*b[1],a[1]*b[0]);
const compare = (a: Fraction, b: Fraction) => a[0]*b[1] > b[0]*a[1] ? 1 : a[0]*b[1] < b[0]*a[1] ? -1 : 0;

const approves = (b: Record<string, string[]>, who: string, candidate: string) =>
  own(b, who) && b[who].includes(candidate);

/** Exact acceptance of a unique candidate; the evidence boundary must be
 * satisfied even if an apparently sufficient subset of data is available. */
export function evaluateWikiMerge(rule: MergeRule, x: MergeSnapshot): MergeVerdict {
  const candidates = ordered(x.candidates);
  const scores = Object.fromEntries(candidates.map(c => [c, 0]));
  let participation: MergeParticipation = { responded: [], consented: [], objected: [], abstained: [], silent: [] };
  let recordedObjections: MergeVerdict["objections"] = [];
  const pending = (reason: string): MergeVerdict => ({ passed: false, winner: null, scores, minorities: candidates, objections: recordedObjections, participation, excluded: [], reason });
  const passed = (winner: string): MergeVerdict => ({ passed: true, winner, scores, minorities: candidates.filter(c => c !== winner), objections: recordedObjections, participation, excluded: [], reason: "rule satisfied" });
  if (!x.complete) return pending("incomplete evidence");
  if (x.hold) return pending("facilitator hold");
  if (!candidates.length || !unique(candidates) || candidates.some(c => !hash.test(c)) ||
      !x.eligible.length || !unique(x.eligible) || !Number.isSafeInteger(x.asOf) || x.asOf < 0)
    return pending("invalid snapshot");
  const eligible = new Set(x.eligible);
  const known = new Set(candidates);
  if (Object.entries(x.ballots).some(([v, b]) => !eligible.has(v) || !Array.isArray(b) || b.some(c => !known.has(c))))
    return pending("invalid ballot evidence");
  if (x.objections.some(o => !eligible.has(o.member) || !known.has(o.candidate) || !o.reason.trim()))
    return pending("invalid objection evidence");
  recordedObjections = x.objections
    .filter(o => !o.withdrawn)
    .map(o => ({ member: o.member, candidate: o.candidate, reason: o.reason }))
    .sort((p, q) => p.member.localeCompare(q.member) || p.candidate.localeCompare(q.candidate) || p.reason.localeCompare(q.reason));
  const objectedSet = new Set(recordedObjections.map(o => o.member));
  const consented = ordered(x.eligible.filter(v => own(x.ballots, v) && x.ballots[v].length > 0 && !objectedSet.has(v)));
  const abstained = ordered(x.eligible.filter(v => own(x.ballots, v) && x.ballots[v].length === 0 && !objectedSet.has(v)));
  const responded = ordered([...new Set([...consented, ...abstained, ...objectedSet])].filter(v => eligible.has(v)));
  const silentMembers = ordered(x.eligible.filter(v => !responded.includes(v)));
  participation = { responded, consented, objected: ordered([...objectedSet]), abstained, silent: silentMembers };
  const blocked = new Set(recordedObjections.map(o => o.candidate));
  const select = (winners: string[]): MergeVerdict => winners.length === 1 ? passed(winners[0])
    : pending(winners.length ? "multiple qualifying candidates" : "threshold not met");

  if (rule.kind === "single-approver") {
    if (!eligible.has(rule.steward)) return pending("ineligible steward");
    // Direct ballot takes precedence. Only an adapter-verified proxy may act.
    const proxy = x.stewardProxy && own(x.stewardProxy, rule.steward) ? x.stewardProxy[rule.steward] : undefined;
    const voter = own(x.ballots, rule.steward) ? rule.steward : proxy;
    if (!voter || !eligible.has(voter)) return pending("steward approval missing");
    return select(candidates.filter(c => approves(x.ballots, voter, c)));
  }
  if (rule.kind === "no-reasoned-objection") {
    if (!Number.isSafeInteger(rule.deadline) || rule.deadline < 0) return pending("invalid deadline");
    const quorum = rule.quorum ?? DEFAULT_CONSENT_QUORUM;
    if (!Number.isFinite(quorum) || quorum <= 0 || quorum > 1) return pending("invalid quorum");
    if (x.asOf < rule.deadline) return pending("consent window open");
    const responseShare = fraction(BigInt(participation.responded.length), BigInt(x.eligible.length));
    if (compare(responseShare, decimal(quorum)) <= 0) return pending("no-quorum");
    return select(candidates.filter(c => !blocked.has(c)));
  }
  if (rule.kind === "unanimous" && rule.scope === "members")
    return select(candidates.filter(c => !blocked.has(c) && x.eligible.every(v => approves(x.ballots, v, c))));

  // Use deterministic ordering and do not redistribute absent chamber power.
  const chambers = [...x.chambers].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (!chambers.length || !unique(chambers.map(c => c.id)) || chambers.some(c => !finite(c.power)))
    return pending("invalid chamber evidence");
  const totalPower = chambers.reduce((s, c) => s + c.power, 0);
  if (!Number.isFinite(totalPower) || totalPower <= 0) return pending("missing chamber power");
  const exactPower = chambers.reduce((sum, c) => plus(sum, decimal(c.power)), zero);
  const exactScores = Object.fromEntries(candidates.map(c => [c, zero]));
  const active = chambers.filter(c => c.power > 0);
  const allSupport = new Set(candidates);
  let silent = false;
  for (const c of active) {
    const out = c.outcome;
    if (!out) return pending("unreadable chamber");
    const voters = ordered(Object.keys(out.weights));
    if (voters.some(v => !eligible.has(v) || !finite(out.weights[v])) ||
        Object.entries(out.ballots).some(([v, b]) => !eligible.has(v) || !own(x.ballots, v) ||
          !Array.isArray(b) || !unique(b) || b.some(k => !known.has(k)) ||
          ordered(b).join(",") !== ordered([...new Set(x.ballots[v])]).join(",")))
      return pending("invalid native outcome");
    // A native weight may be zero. Positive weight must refer to a ballot.
    if (voters.some(v => out.weights[v] > 0 && !own(out.ballots, v))) return pending("unbound native weight");
    const total = voters.reduce((s, v) => s + out.weights[v], 0);
    if (!Number.isFinite(total)) return pending("invalid native total");
    if (!total) silent = true;
    const exactTotal = voters.reduce((sum, v) => plus(sum, decimal(out.weights[v])), zero);
    for (const candidate of candidates) {
      const support = voters.reduce((s, v) => s + (approves(out.ballots, v, candidate) ? out.weights[v] : 0), 0);
      const exactSupport = voters.reduce((sum, v) => approves(out.ballots, v, candidate) ? plus(sum, decimal(out.weights[v])) : sum, zero);
      if (!total || compare(exactSupport, exactTotal) !== 0) allSupport.delete(candidate);
      if (total) {
        scores[candidate] += (c.power / totalPower) * (support / total);
        exactScores[candidate] = plus(exactScores[candidate], times(divide(decimal(c.power), exactPower), divide(exactSupport, exactTotal)));
      }
    }
  }
  if (rule.kind === "unanimous") return select(candidates.filter(c => !blocked.has(c) && allSupport.has(c)));
  if (rule.chamberQuorum !== false && silent) return pending("chamber quorum missing");
  // Unique leader; exact decimal fractions prevent a display rounding error
  // from silently promoting a candidate just below the threshold.
  const threshold = rule.threshold ?? 0.75;
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) return pending("invalid threshold");
  const ranked = [...candidates].sort((a, b) => compare(exactScores[b], exactScores[a]) || (a < b ? -1 : a > b ? 1 : 0));
  return select(compare(exactScores[ranked[0]], decimal(threshold)) >= 0 && (ranked.length === 1 || compare(exactScores[ranked[0]], exactScores[ranked[1]]) > 0) ? [ranked[0]] : []);
}

/** Rules with unlike semantics are not ordered by a numeric threshold. An
 * amendment must satisfy the old rule; incomparable replacement policies
 * are not silently classified as stronger. Integration remains a later gate. */
export function sameMergeRule(a: MergeRule, b: MergeRule): boolean {
  if (a.kind === "single-approver" && b.kind === a.kind) return a.steward === b.steward;
  if (a.kind === "supermajority" && b.kind === a.kind) return (a.chamberQuorum !== false) === (b.chamberQuorum !== false) && (a.threshold ?? 0.75) === (b.threshold ?? 0.75);
  if (a.kind === "no-reasoned-objection" && b.kind === a.kind) return a.deadline === b.deadline && (a.quorum ?? DEFAULT_CONSENT_QUORUM) === (b.quorum ?? DEFAULT_CONSENT_QUORUM);
  if (a.kind === "unanimous" && b.kind === a.kind) return a.scope === b.scope;
  return false;
}
