// Operator-reviewed charter release pins. An empty production allowlist is intentional.
import { openReviewedRhoGovCharterV2, type ReviewedD1CharterOptions, type ReviewedD1CharterRelease } from "./charter-v2-http.js";
import type { CharterV2JournalEnvironment } from "./charter-v2-journal.js";
import { publicKeyOf, revAddressOf } from "./keys.js";
import { planRhoGovV2Preview } from "./success-charter-v2.js";

type Members = Parameters<typeof planRhoGovV2Preview>[1];
export type BrowserCharterScope = Readonly<{
  node: string; groupUri: string; issueUri: string; groupId: string;
  genesis: string; liveGenesis: string; wallet: string;
}>;
export type BrowserCharterPin = Readonly<{
  release: ReviewedD1CharterRelease; groupId: string; phloLimit: number; phloPrice: number;
}>;
const buildAllowlist: readonly BrowserCharterPin[] = Object.freeze([]);
export type CharterPreview = Readonly<{
  proposalId: string; groupId: string; charterHash: string; locator: string;
  title: string; voters: readonly string[]; rule: unknown;
}>;
export type CharterReview = Readonly<{
  plan: CharterPreview; exactTerm: string; node: string; networkId: string;
  shardId: string; genesisHash: string; groupUri: string; issueUri: string;
  wallet: string; phloLimit: number; phloPrice: number;
  build: string; sourceCommit: string; contractDigest: string;
}>;
export type CharterResult = Readonly<{ status: "pending" | "unknown" | "cancelled"; reason?: string }>;

const goodFee = (n: number) => Number.isSafeInteger(n) && n > 0;
export function resolveBrowserCharterPin(scope: BrowserCharterScope | null,
  allowlist: readonly BrowserCharterPin[] = buildAllowlist): BrowserCharterPin | null {
  if (!scope || !scope.wallet || !/^[a-f0-9]{64}$/.test(scope.genesis) ||
      scope.liveGenesis !== scope.genesis) return null;
  // Compare the selected URL itself, not URL.origin (which would strip a user, path or query).
  const origin = scope.node.replace(/\/+$/, "");
  if (!origin.startsWith("https://")) return null;
  const matches = allowlist.filter(({release: {target}, groupId, phloLimit, phloPrice}) =>
    origin === target.origin && scope.genesis === target.genesisHash &&
    scope.groupUri === target.groupUri && scope.issueUri === target.issueUri &&
    scope.groupId === groupId && goodFee(phloLimit) && goodFee(phloPrice) && goodFee(phloLimit * phloPrice));
  if (matches.length !== 1) return null;
  const p = matches[0];
  return Object.freeze({...p, release:Object.freeze({...p.release, target:Object.freeze({...p.release.target})})});
}

export function sameCharterPreview(a: CharterPreview, b: CharterPreview) {
  return a.proposalId === b.proposalId && a.groupId === b.groupId &&
    a.charterHash === b.charterHash && a.locator === b.locator && a.title === b.title &&
    a.voters.length === b.voters.length && a.voters.every((addr, j) => addr === b.voters[j]);
}

type Inputs = {
  current: () => BrowserCharterScope | null;
  readMembers: (groupId: string) => Promise<Members>;
  key: () => string | null;
  journal: () => CharterV2JournalEnvironment;
  review: (request: CharterReview) => Promise<boolean>;
};
/** Pins/fetch are injectable in hosted fixtures, never sourced from the app runtime. */
export async function openBrowserReviewedCharter(signed: unknown, expected: CharterPreview,
  deps: Inputs, fixtures?: {allowlist: readonly BrowserCharterPin[]; fetcher?: ReviewedD1CharterOptions["fetcher"]}): Promise<CharterResult> {
  const selected = deps.current();
  const chosen = resolveBrowserCharterPin(selected, fixtures?.allowlist);
  if (!selected || !chosen || expected.groupId !== selected.groupId)
    throw new Error("No reviewed D-1 charter destination matches this group");
  const scope = Object.freeze({...selected});
  const {release, phloLimit, phloPrice} = chosen;
  const {target} = release;
  const fingerprint = JSON.stringify(chosen);
  const stillCurrent = () => {
    const active = deps.current();
    const pin = resolveBrowserCharterPin(active, fixtures?.allowlist);
    return active?.wallet === scope.wallet && pin && JSON.stringify(pin) === fingerprint ? target : null;
  };
  const members = await deps.readMembers(scope.groupId);
  const plan = planRhoGovV2Preview(signed, members);
  if (!stillCurrent() || !sameCharterPreview(plan, expected))
    throw new Error("The selected group, wallet or exact charter preview changed");
  // Public identity only. The bridge obtains the lazy private key separately after approval.
  const deployer = (() => {
    const walletKey = deps.key();
    if (!walletKey || revAddressOf(walletKey) !== scope.wallet ||
        !members.some(m => m.addr === scope.wallet && m.role === "admin"))
      throw new Error("The reviewed charter wallet is not an active group admin");
    return publicKeyOf(walletKey);
  })();
  let declined = false;
  try {
    return await openReviewedRhoGovCharterV2({artifact:signed,members,target,phloLimit,phloPrice,deployer},
      async exactTerm => {
        if (!stillCurrent()) return false;
        if (await deps.review({plan,exactTerm,node:target.origin,networkId:target.networkId,
          shardId:target.shardId,genesisHash:target.genesisHash,groupUri:target.groupUri,issueUri:target.issueUri,
          wallet:scope.wallet,phloLimit,phloPrice,build:target.build,sourceCommit:release.sourceCommit,
          contractDigest:release.contractDigest}) !== true) { declined = true; return false; }
        return !!stillCurrent();
      },
      () => stillCurrent() ? deps.key() : null, deps.journal(),
      {release,currentTarget:stillCurrent,fetcher:fixtures?.fetcher});
  } catch (error) {
    if (declined) return {status:"cancelled",reason:"explicitly-declined"};
    throw error;
  }
}
