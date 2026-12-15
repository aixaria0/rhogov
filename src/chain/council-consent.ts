export type ConsentResponseKind = "object" | "resolve" | "withdraw" | "abstain";
export interface ConsentEntry {
  author: string; kind: ConsentResponseKind; reason: string; height: number;
}
export interface ConsentPolicy {
  version: "consent-policy/1"; rollPolicy: "frozen" | "open"; reobject: boolean;
}
export interface CombinedConsentPolicy extends ConsentPolicy { freezeArgs: boolean; }
export interface ConsentAdmission {
  author: string; kind: "enroll"; member: string; height: number; seq: number;
}
/** Unknown/malformed policy is not silently interpreted as legacy. */
export function readConsentPolicy(raw: unknown): ConsentPolicy | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  if (Object.keys(p).sort().join(",") !== "reobject,rollPolicy,version" ||
      p.version !== "consent-policy/1" || (p.rollPolicy !== "frozen" && p.rollPolicy !== "open") ||
      typeof p.reobject !== "boolean") return null;
  return { version:p.version, rollPolicy:p.rollPolicy, reobject:p.reobject };
}
export interface ArgumentsSnapshot {
  boardId: string; status: "recorded" | "absent" | "unpaired" | "invalid-options";
  count?: number; hash?: string; opener?: string; codec?: string;
}
/** Accept exact legacy policy or exact combined policy; reject all other shapes. */
export function readCombinedConsentPolicy(raw: unknown): CombinedConsentPolicy | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  if (Object.keys(p).sort().join(",") !== "freezeArgs,reobject,rollPolicy,version" || typeof p.freezeArgs !== "boolean") return null;
  const {freezeArgs,...rest} = p;
  const policy = readConsentPolicy(rest);
  return policy ? {...policy,freezeArgs} : null;
}
export interface CouncilConsent {
  freezeArgs?: boolean;
  argsAt?: ArgumentsSnapshot;
  policy?: ConsentPolicy | CombinedConsentPolicy | null;
  openingRoll?: string[];
  rollHistory?: ConsentAdmission[];
  responded?: number; eligible?: number;
  proposal: string; until: number; roll: string[]; history: ConsentEntry[];
  responses: Record<string, ConsentResponseKind>;
  standing: Record<string, string>;
  closed: boolean;
  outcome: "pending" | "safe-enough-to-try" | "objection-outstanding";
}
export function consentStatus(round: CouncilConsent, member: string): ConsentResponseKind | "silent" | "outside-roll" {
  return round.roll.includes(member) ? round.responses[member] ?? "silent" : "outside-roll";
}

// Index is the native public-options index, not a sorted UI row or a sealed reveal.
export function argumentTiming(round: CouncilConsent | undefined, boardId: string, index: number): "opening" | "later" | "unknown" {
  const at = round?.argsAt;
  if (at?.status !== "recorded" || at.boardId !== boardId || at.count === undefined ||
      !Number.isSafeInteger(index) || index < 0) return "unknown";
  return index < at.count ? "opening" : "later";
}
