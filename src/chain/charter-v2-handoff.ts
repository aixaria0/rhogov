// Explicit V2 charter transport bridge. No browser or public-node adapter is
// installed here; production must prove its target/reads before wiring one.
import { writeProgram } from "./rgov-core.js";
import { publicKeyOf, revAddressOf, signDeployData, verifyD1DeployData, type DeployData } from "./keys.js";
import { inspectRhoGovV2ForPreview, planRhoGovV2Preview, readRhoGovCharterPolicyV2 } from "./success-charter-v2.js";
import { withCharterV2Reservation, type CharterV2JournalEnvironment, type CharterV2SignedReceipt } from "./charter-v2-journal.js";
import { observeCharterV2Issue } from "./charter-protocol-v2.js";
import type { Tick } from "./node.js";

type Member = { addr: string; role: string };
export type V2Target = Readonly<{
  origin: string; networkId: string; shardId: string; genesisHash: string;
  build: string; groupUri: string; issueUri: string;
}>;
type Preview = {
  artifact: unknown; members: Member[]; target: V2Target;
  phloLimit: number; phloPrice: number; deployer: string;
};
export type V2Observed = {
  target: V2Target; signing: "d1" | "unsupported"; acceptsDeploys: boolean;
  topologyGenesis: string; blockZeroGenesis: string; height: number; minPhloPrice: number;
  group: { id: string; members: Member[] };
  issue: unknown | null; // uncoerced, commit-bound Issue/4 observation, not an opener's result
};
type Request = Readonly<{ target: V2Target; groupId: string; proposalId: string }>;
export type V2ReadAdapter = { read: (r: Request) => Promise<V2Observed> };
// sendExactlyOnce must pin origin, reject redirects/retries and POST these bytes
// only. It must not call generic RNode.deploy/submit or clear a receipt.
export type V2SendAdapter = V2ReadAdapter & {
  sendExactlyOnce: (target: V2Target, receipt: CharterV2SignedReceipt) => Promise<unknown>;
};

const hex64 = /^[a-f0-9]{64}$/;
const uri = /^rho:id:[a-z0-9]+$/;
const pos = (n: number) => Number.isSafeInteger(n) && n > 0;
function pinTarget(t: V2Target): V2Target {
  const { origin, networkId, shardId, genesisHash, build, groupUri, issueUri } = t;
  const u = new URL(origin);
  if (u.protocol !== "https:" || u.origin !== origin || !networkId.trim() || !/^\/[A-Za-z0-9._/-]+$/.test(shardId)
      || !hex64.test(genesisHash) || !build.trim() || !uri.test(groupUri) || !uri.test(issueUri) || groupUri === issueUri)
    throw new Error("invalid V2 pinned deployment target");
  return Object.freeze({ origin, networkId, shardId, genesisHash, build, groupUri, issueUri });
}
const memberKey = (members: Member[]) => JSON.stringify(members.map(m=>[m.addr,m.role]).sort((a,b)=>a[0].localeCompare(b[0])));
const q = (s: string) => JSON.stringify(s);
function plan(input: Preview) {
  const target=pinTarget(input.target), artifact=inspectRhoGovV2ForPreview(input.artifact);
  const preview=planRhoGovV2Preview(artifact,input.members);
  const { phloLimit, phloPrice, deployer }=input;
  if (!pos(phloLimit) || !pos(phloPrice) || !Number.isSafeInteger(phloLimit*phloPrice) || !/^04[a-f0-9]{128}$/.test(deployer))
    throw new Error("invalid V2 fee/authorizer preview");
  const term="new return in {\n"+writeProgram(target.issueUri,"self","open",[
    q(preview.proposalId),q(preview.groupId),q(preview.title),q("approval"),
    '["approve", "reject", "abstain"]',
    "{"+preview.voters.map(v=>q(v)+": true").join(", ")+"}",
  ])+"\n}";
  // The reviewed destination, signer and fee are inside the exact signed term.
  const reviewedTerm="// Charter V2 reviewed scope "+JSON.stringify({target,deployer,phloPrice,phloLimit})+"\n"+term;
  const request=Object.freeze({target,groupId:preview.groupId,proposalId:preview.proposalId});
  const scope={genesisHash:target.genesisHash,shardId:target.shardId,groupUri:target.groupUri,
    issueUri:target.issueUri,groupId:preview.groupId,charterHash:preview.charterHash};
  return {target,artifact,preview,request,scope,reviewedTerm,phloLimit,phloPrice,deployer,members:memberKey(input.members)};
}
type Draft = ReturnType<typeof plan>;
function checkObserved(p: Draft, seen: V2Observed, writing: boolean) {
  if (JSON.stringify(pinTarget(seen.target))!==JSON.stringify(p.target) || seen.signing!=="d1"
      || seen.blockZeroGenesis!==p.target.genesisHash || seen.topologyGenesis!==p.target.genesisHash
      || !pos(seen.height) || !pos(seen.minPhloPrice) || (writing && (seen.acceptsDeploys!==true || p.phloPrice<seen.minPhloPrice)))
    throw new Error("D-1 identity/admission not verified");
  if (seen.group.id!==p.preview.groupId || memberKey(seen.group.members)!==p.members)
    throw new Error("group electorate or authority changed during review");
  const after=planRhoGovV2Preview(p.artifact,seen.group.members);
  if (after.title!==p.preview.title || JSON.stringify(after.voters)!==JSON.stringify(p.preview.voters))
    throw new Error("immutable V2 reference or roll changed");
}
function matchIssue(p: Draft, seen: V2Observed) {
  if (seen.issue===null) return null;
  const raw=seen.issue as Record<string, unknown>;
  const observed=observeCharterV2Issue(raw,{proposalId:p.preview.proposalId,groupId:p.preview.groupId});
  if (raw.title!==p.preview.title || observed.charterHash!==p.preview.charterHash)
    throw new Error("existing V2 reference does not match reviewed charter");
  // Issue/4 exposes maps and may omit rollLog. Never synthesize an empty
  // history or infer wallet verification from that reference-only observation.
  if (!Object.hasOwn(raw,"rollLog")) return { ruleVerified:false } as const;
  const signed=readRhoGovCharterPolicyV2({
    ...raw,id:p.preview.proposalId,voters:Object.keys(raw.voters as object),guests:Object.keys(raw.guests as object),
  },p.artifact,{groupId:p.preview.groupId,charterHash:p.preview.charterHash},seen.group.members);
  if (!signed.ruleVerified) throw new Error("existing V2 reference was not authenticated");
  return signed;
}
function matchReceipt(p: Draft,r: CharterV2SignedReceipt) {
  const d=r.signed.data;
  return r.state==="signed" && r.proposalId===p.preview.proposalId
    && Object.entries(p.scope).every(([k,v])=>r.scope[k as keyof typeof p.scope]===v)
    && r.signed.deployer===p.deployer && r.signed.sigAlgorithm==="secp256k1"
    && d.term===p.reviewedTerm && d.shardId===p.target.shardId
    && d.phloPrice===p.phloPrice && d.phloLimit===p.phloLimit && pos(d.timestamp)
    && Number.isSafeInteger(d.validAfterBlockNumber) && d.validAfterBlockNumber>=0
    && verifyD1DeployData(d,r.signed.deployer,r.signed.signature,p.target.genesisHash);
}
class ExistingProposal extends Error {
  constructor(readonly ruleVerified: boolean){super("Existing V2 proposal");}
}
export async function handoffRhoGovCharterV2(input: Preview, tick: Tick, key: () => string|null,
  journal: CharterV2JournalEnvironment, adapter: V2SendAdapter) {
  if (typeof tick.review!=="function") throw new Error("explicit V2 charter review required");
  const p=plan(input), review=tick.review;
  let acceptedHeight=0;
  try {
    return await withCharterV2Reservation(p.scope,journal,{
      beforeReserve: async () => {
        if (await review(p.reviewedTerm)!==true) return false;
        const seen=await adapter.read(p.request); // no reads or signing before explicit approval
        checkObserved(p,seen,true);
        const existing=matchIssue(p,seen);
        if (existing) throw new ExistingProposal(existing.ruleVerified);
        const secret=key();
        if (!secret || publicKeyOf(secret)!==p.deployer
            || !seen.group.members.some(m=>m.addr===revAddressOf(secret)&&m.role==="admin"))
          throw new Error("reviewed V2 administrator unavailable");
        acceptedHeight=seen.height;
        return true;
      },
      prepareSigned: () => {
        const secret=key();
        if (!secret || publicKeyOf(secret)!==p.deployer || !pos(acceptedHeight))
          throw new Error("V2 key or admission changed before signing");
        const data: DeployData = { term:p.reviewedTerm,timestamp:Date.now(),phloLimit:p.phloLimit,
          phloPrice:p.phloPrice,validAfterBlockNumber:Math.max(0,acceptedHeight-1),shardId:p.target.shardId };
        return {data,...signDeployData(data,secret,p.target.genesisHash),sigAlgorithm:"secp256k1"};
      },
      validateReceipt: r => matchReceipt(p,r) && r.signed.data.validAfterBlockNumber===Math.max(0,acceptedHeight-1),
      send: async r => {
        const acknowledgement=await adapter.sendExactlyOnce(p.target,r);
        // The pinned node returns a JSON string, not a success-shaped object.
        return acknowledgement==="Success!\nDeployId is: "+r.signed.signature;
      },
    });
  } catch(e) {
    if (e instanceof ExistingProposal) return {status:"pending",reason:e.ruleVerified ? "existing-observation" : "existing-reference-unverified"} as const;
    throw e;
  }
}

// Explicitly read-only. Neither absence nor a matching observation grants a retry.
export async function inspectRhoGovCharterV2Handoff(input: Preview,r: CharterV2SignedReceipt,adapter: V2ReadAdapter) {
  const p=plan(input);
  if (!matchReceipt(p,r)) throw new Error("V2 retained receipt does not match reviewed intent");
  const seen=await adapter.read(p.request);
  checkObserved(p,seen,false);
  const observed=matchIssue(p,seen);
  return {status:observed?"pending":"unknown",reason:!observed?"not-observed-no-resend":
    observed.ruleVerified?"matching-observation":"matching-reference-unverified",receipt:r} as const;
}
