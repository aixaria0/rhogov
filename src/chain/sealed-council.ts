import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { channelText } from "./rgov-core.js";

export interface SealedRound {
  nonce: string;
  commitUntil: number;
  revealUntil: number;
  commits: Record<string, string>;
  reveals: Record<string, string>;
  withdrawn: string[];
  closed: boolean;
}

export function newSealNonce(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
}

export function sealedDigest(issue: string, round: string, author: string, nonce: string, payload: string): string {
  return bytesToHex(sha256(utf8ToBytes(["rhogov-sealed/1", issue, round, author, nonce, sealedPayload(payload)].join("|"))));
}

export function sealedPayload(payload: string): string {
  const wire = channelText.encode(payload);
  if (!wire || wire.length > 2048) throw new Error("This sealed contribution is too long or empty.");
  return wire;
}

export function sealedPhase(round: SealedRound, height: number): "commit" | "reveal" | "finish" | "closed" {
  if (round.closed) return "closed";
  if (height < round.commitUntil) return "commit";
  return height < round.revealUntil ? "reveal" : "finish";
}

export function readSealedEstimate(payload: string, chambers: string[]): string[] {
  try {
    const raw: unknown = JSON.parse(payload);
    if (!Array.isArray(raw)) return [];
    const allowed = new Set(chambers);
    const values = new Map<string, number>();
    for (const entry of raw) {
      if (typeof entry !== "string") return [];
      const pivot = entry.lastIndexOf("=");
      const id = entry.slice(0, pivot);
      const n = entry.slice(pivot + 1);
      if (pivot < 1 || !allowed.has(id) || values.has(id) || !/^(?:0|[1-9][0-9]?|100)$/.test(n)) return [];
      values.set(id, Number(n));
    }
    return [...values].map(([id, n]) => `${id}=${n}`);
  } catch { return []; }
}
