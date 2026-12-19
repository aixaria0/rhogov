export type ConsentResponseKind = "object" | "resolve" | "withdraw" | "abstain";
export interface ConsentEntry {
  author: string; kind: ConsentResponseKind; reason: string; height: number;
}
export interface CouncilConsent {
  proposal: string; until: number; roll: string[]; history: ConsentEntry[];
  responses: Record<string, ConsentResponseKind>;
  standing: Record<string, string>;
  closed: boolean;
  outcome: "pending" | "safe-enough-to-try" | "objection-outstanding";
}
export function consentStatus(round: CouncilConsent, member: string): ConsentResponseKind | "silent" | "outside-roll" {
  return round.roll.includes(member) ? round.responses[member] ?? "silent" : "outside-roll";
}
