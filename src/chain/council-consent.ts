export type ConsentResponseKind = "object" | "resolve" | "withdraw" | "abstain";
export interface ConsentEntry {
  author: string; kind: ConsentResponseKind; reason: string; height: number;
}
export interface ArgumentsSnapshot {
  boardId: string; status: "recorded" | "absent" | "unpaired" | "invalid-options";
  count?: number; hash?: string; opener?: string; codec?: string;
}
export interface CouncilConsent {
  freezeArgs?: boolean;
  argsAt?: ArgumentsSnapshot;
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
