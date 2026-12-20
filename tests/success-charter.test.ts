// #291 shared-vector conformance: identical proposal ID/title/hash mapping.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { opening } from "../src/chain/charter-policy.js";
import { proposalId, parseCharterTitle, encodeCharterTitle, readCharterIssue,
         verifyCharterSignatures, type ExportedCharter } from "../src/chain/success-charter";
import { revAddressOf } from "../src/chain/keys";
const vector=JSON.parse(readFileSync(new URL("../contract/success-charter-1-vector.json",import.meta.url),"utf8"));
const key=new Uint8Array(32).fill(1);
const anchor=vector.content.proposer;
const digest=sha256(new TextEncoder().encode("qos:success-charter/1:handoff\n"+vector.charterHash+"\n"+anchor));
const signature=secp256k1.sign(digest,key,{prehash:false,format:"compact"});
const pub=secp256k1.getPublicKey(key,true);
const toHex=(b:Uint8Array)=>[...b].map((n)=>n.toString(16).padStart(2,"0")).join("");
const charter:ExportedCharter={...vector.content,charterHash:vector.charterHash,
    signatures:["sc1:"+anchor+":"+toHex(pub)+":"+toHex(signature)]};
const title=encodeCharterTitle(charter);
assert.deepEqual(parseCharterTitle(title),charter);
assert.equal(proposalId(charter.charterHash),vector.proposalId);
assert.ok(title.startsWith("qos/success-charter/1:"));
const group=[{addr:revAddressOf(toHex(key)),role:"admin"}];
assert.doesNotThrow(()=>verifyCharterSignatures(charter,group));
assert.throws(()=>verifyCharterSignatures(charter,[{...group[0],addr:"wrong"}]));
assert.throws(()=>verifyCharterSignatures({...charter,signatures:[]},group));
const unsupportedPolicy = { ...charter, charterRule: { id: "simple-majority", version: 1, settings: {} } };
assert.throws(() => encodeCharterTitle(unsupportedPolicy), /explicit charterRule requires a versioned charter reference/);
assert.throws(() => opening(unsupportedPolicy, group.map(m => m.addr)), /explicit charterRule requires a versioned charter reference/);
const plan = opening(charter, group.map(m => m.addr));
const item={id:vector.proposalId,gid:charter.group.id,...plan,status:"open",mode:"approval",guests:[],rollLog:[]};
assert.equal(readCharterIssue(item,charter.group.id,charter.charterHash).status,"pending");
assert.equal(readCharterIssue({...item,status:"closed"},charter.group.id,charter.charterHash).status,"pending");
assert.throws(()=>readCharterIssue({...item,title:item.title+"x"},charter.group.id,charter.charterHash));
assert.throws(()=>readCharterIssue({...item,gid:"another"},charter.group.id,charter.charterHash));
console.log("PASS: RhoGov success-charter Issue/4 adapter, shared vector and tamper controls");


// Regression: TOFU attribution must never be promoted to a signature.
const trustBoundary = await import("../src/chain/success-charter");
assert.equal(trustBoundary.CHARTER_AUTHORIZATION_TRUST.walletSignature, "secp256k1-wallet-verified");
assert.equal(trustBoundary.CHARTER_AUTHORIZATION_TRUST.dyncapAttribution, "hash-only-tofu-unverified");
assert.equal(trustBoundary.CHARTER_AUTHORIZATION_TRUST.pollRatification, "not-independently-verified");


// Native ballot audit must not promote an opener's result to ratification.
const {auditCharterBallots}=await import("../src/chain/success-charter");
const baseAudit:{status:string;mode:string;options:string[];voters:string[];guests:string[];ballots:Record<string,string[]>;rollLog:{seq:number;voters:number;ballotsBefore:number}[]}={status:"closed",mode:"approval",options:["approve","reject","abstain"],
 voters:["wallet-a","wallet-b"],guests:[],ballots:{"wallet-a":["approve"],"wallet-b":["reject"]},rollLog:[]};
const audited=auditCharterBallots(baseAudit,["wallet-a","wallet-b"]);
assert.deepEqual({ok:audited.ok,yes:audited.yes,no:audited.no},{ok:true,yes:1,no:1});
assert.equal(readCharterIssue({...item,status:"closed"},
 charter.group.id,charter.charterHash).status,"pending");
for(const changed of [
 {...baseAudit,ballots:{"outsider":["approve"]}},
 {...baseAudit,ballots:{"wallet-a":["approve","reject"]}},
 {...baseAudit,voters:["wallet-a","wallet-a"]},
 {...baseAudit,guests:["guest"]},
 {...baseAudit,rollLog:[{seq:2,voters:2,ballotsBefore:1}]},
 {...baseAudit,status:"open"}
]) assert.equal(auditCharterBallots(changed,["wallet-a","wallet-b"]).ok,false);
console.log("PASS: native ballot audit rejects roll mutation, outsider, malformed, guest and premature promotion");

const {simulateCharterPolicy}=await import("../src/chain/success-charter");
const policy={quorumNumerator:2,quorumDenominator:3,approvalNumerator:1,approvalDenominator:2};
const three={...baseAudit,voters:["a","b","c"],ballots:{a:["approve"],b:["approve"]}};
const threeAudit=auditCharterBallots(three,["a","b","c"]);
assert.equal(threeAudit.absent,1);
assert.equal(simulateCharterPolicy(threeAudit,policy).verdict,"approve");
assert.equal(simulateCharterPolicy({...threeAudit,cast:1},policy).verdict,"inconclusive");
assert.equal(simulateCharterPolicy(audited,policy).verdict,"reject");
assert.equal(simulateCharterPolicy(auditCharterBallots({...baseAudit,voters:["wallet-a"]},["wallet-a","wallet-b"]),policy).verdict,"inconclusive");
for(const bad of [{...policy,quorumDenominator:0},{...policy,approvalNumerator:3},{...policy,quorumNumerator:-1}])
  assert.throws(()=>simulateCharterPolicy(audited,bad));
console.log("PASS: explicit quorum/strict-majority simulation, abstention, invalid policy and fail-closed roll");

const {auditCharterEvidence}=await import("../src/chain/success-charter");
const hash="a".repeat(64), block="b".repeat(64), proofDigest="c".repeat(64);
const envelope={
 schema:"charter-ratification-evidence/1" as const,charterHash:hash,groupId:"council",
 issueId:proposalId(hash),
 policy:{version:"v1",digest:proofDigest,source:"approved council policy",verified:true},
 electorate:{blockHash:block,rollDigest:proofDigest,verified:true},
 tally:{blockHash:block,ballotDigest:proofDigest,weightsDigest:proofDigest,delegationDigest:proofDigest,
        nativeWinner:"approve",reproduced:true},
 finality:{blockHash:block,proofDigest:proofDigest,verified:true}
};
const expected={charterHash:hash,groupId:"council"};
assert.equal(auditCharterEvidence(envelope,expected,threeAudit).ready,true);
assert.equal(auditCharterEvidence({...envelope,policy:{...envelope.policy,verified:false}},expected,threeAudit).ready,false);
assert.equal(auditCharterEvidence({...envelope,finality:{...envelope.finality,blockHash:proofDigest}},expected,threeAudit).ready,false);
assert.equal(auditCharterEvidence({...envelope,tally:{...envelope.tally,reproduced:false}},expected,threeAudit).ready,false);
assert.equal(auditCharterEvidence(envelope,{...expected,groupId:"other"},threeAudit).ready,false);
assert.equal(auditCharterEvidence(envelope,expected,{...threeAudit,ok:false}).ready,false);
console.log("PASS: evidence gate rejects policy, tally, finality, identity and ballot mismatches");

// Cross-repo negative vector: an attributed member is never a dyncap signer,
// even with a newly computed content hash and valid wallet authorization.
const withMemberSignature = {...vector.content, members: vector.content.members.map((m:any,i:number)=>i===0?{...m,signature:"synthetic-dyncap-claim"}:m)};
function canonicalForFixture(v:any):string {
  if (v===null || typeof v!=="object") return JSON.stringify(v);
  if (Array.isArray(v)) return "["+v.map(canonicalForFixture).join(",")+"]";
  return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonicalForFixture(v[k])).join(",")+"}";
}
const encoded = (content:any):ExportedCharter=>{
  const hash=toHex(sha256(new TextEncoder().encode(canonicalForFixture(content))));
  const sig=secp256k1.sign(sha256(new TextEncoder().encode("qos:success-charter/1:handoff\n"+hash+"\n"+anchor)),key,{prehash:false,format:"compact"});
  return {...content,charterHash:hash,signatures:["sc1:"+anchor+":"+toHex(pub)+":"+toHex(sig)]};
};
assert.throws(()=>encodeCharterTitle(encoded(withMemberSignature)), /signature|dyncap/i);
assert.throws(()=>verifyCharterSignatures(encoded(withMemberSignature),group), /signature|dyncap/i);
console.log("PASS: cross-repo dyncap member signature exclusion");

const negatives=JSON.parse(readFileSync(new URL("../contract/success-charter-1-negative-vector.json",import.meta.url),"utf8"));
for(const c of negatives.cases) {
  const bad=encoded({...vector.content,objectives:[{...vector.content.objectives[0],[c.field]:c.value}]});
  assert.throws(()=>encodeCharterTitle(bad),/personal-state field/);
}
console.log("PASS: shared rehashed and wallet-authorized private-field vectors rejected");
import * as policyModule from "../src/chain/charter-policy.js";
import {checkPolicy} from "../contract/check-charter-policy.mjs";
checkPolicy(policyModule, charter);

import { checkCharterRuleProposal } from "../contract/check-charter-rule-v1-proposal.mjs";
checkCharterRuleProposal(vector.content, (hash: string) => {
  const input = new TextEncoder().encode("qos:success-charter/1:handoff\n" + hash + "\n" + anchor);
  const sig = secp256k1.sign(sha256(input), key, { prehash: false, format: "compact" });
  return "sc1:" + anchor + ":" + toHex(pub) + ":" + toHex(sig);
}, (artifact: ExportedCharter) => {
  verifyCharterSignatures(artifact, group);
});
import { buildCharterV2, charterReferenceV2 } from "../src/chain/charter-protocol-v2.js";
import { projectRhoGovLegacyCharter, readRhoGovCharterPolicyV2 } from "../src/chain/success-charter-v2.js";

const makeV2 = (numerator: number, denominator: number) =>
  buildCharterV2(vector.content, {
    id: "majority-with-quorum", version: 1, settings: { quorum: { numerator, denominator } },
  }, projectRhoGovLegacyCharter);
const signV2 = (hash: string) => {
  const bytes = new TextEncoder().encode("qos:success-charter/1:handoff\n"+hash+"\n"+anchor);
  const sig = secp256k1.sign(sha256(bytes),key,{prehash:false,format:"compact"});
  return "sc1:"+anchor+":"+toHex(pub)+":"+toHex(sig);
};
const firstV2 = makeV2(1,4);
const signedV2 = { ...firstV2.content, charterHash: firstV2.charterHash, signatures:[signV2(firstV2.charterHash)] };
const makeObservation = (artifact: typeof signedV2) => ({
  id: proposalId(artifact.charterHash), gid: charter.group.id,
  title: charterReferenceV2(artifact, group.map(m=>m.addr), projectRhoGovLegacyCharter).title,
  options: ["approve","reject","abstain"], voters: group.map(m=>m.addr),
  guests: [], rollLog: [], mode: "approval", status: "closed",
});
const v2Observation = makeObservation(signedV2);
const expectedV2 = { groupId:charter.group.id, charterHash:signedV2.charterHash };
const v2Status = readRhoGovCharterPolicyV2(v2Observation,signedV2,expectedV2,group);
assert.equal(v2Status.status,"pending");
assert.equal(v2Status.ruleVerified,true);
const { rollLog: _missingHistory, ...freshV2Observation } = v2Observation;
const freshV2Status = readRhoGovCharterPolicyV2(freshV2Observation,signedV2,expectedV2,group);
assert.equal(freshV2Status.status,"pending");
assert.equal(freshV2Status.ruleVerified,true);
assert.equal(freshV2Status.rollHistory,"not-reported");
assert.equal(freshV2Status.openingEvidence,"unverified");
assert.throws(()=>readRhoGovCharterPolicyV2({...freshV2Observation,rollLog:[{}]},signedV2,expectedV2,group));

assert.ok("rule" in v2Status);
assert.deepEqual(v2Status.rule,{ id:"majority-with-quorum", version:1, settings:{quorum:{numerator:1,denominator:4}} });
assert.equal(readRhoGovCharterPolicyV2(v2Observation,null,expectedV2,group).ruleVerified,false);
assert.throws(()=>readRhoGovCharterPolicyV2({...v2Observation,id:"unrelated"},null,expectedV2,group));
assert.throws(()=>readRhoGovCharterPolicyV2(v2Observation,signedV2,expectedV2,[{...group[0],role:"member"}]));
const secondV2 = makeV2(1,2);
const staleWallet = { ...secondV2.content, charterHash:secondV2.charterHash, signatures:signedV2.signatures };
assert.notEqual(staleWallet.charterHash,signedV2.charterHash);
assert.throws(()=>readRhoGovCharterPolicyV2(makeObservation(staleWallet),staleWallet,
  {groupId:charter.group.id,charterHash:staleWallet.charterHash},group));
console.log("PASS: versioned charter settings are bound to an actual wallet, with status pending");


// Exercise the existing status entry point with a raw Issue/4 row. No second
// read or native tally can substitute for an unverified artifact.
const { Gov } = await import("../src/chain/gov");
const { id: v2Id, rollLog: omittedRollLog, ...v2Stored } = v2Observation;
const v2Raw = { ...v2Stored, voters: Object.fromEntries(v2Stored.voters.map(v => [v, true])), guests: {} };
let v2Reads = 0;
const statusClient = {
  c: { issue: "rho:id:fixture" },
  read: async (_uri: string, verb: string, args: string[]) => {
    assert.equal(verb, "issueOf");
    assert.deepEqual(args, [JSON.stringify(v2Id)]);
    v2Reads++;
    return v2Raw;
  },
} as unknown as InstanceType<typeof Gov>;
const observedV2Status = await Gov.prototype.successCharterStatus.call(statusClient, expectedV2.groupId, expectedV2.charterHash);
assert.equal(observedV2Status.status, "pending");
assert.equal(observedV2Status.proposalId, v2Id);
assert.equal(observedV2Status.artifact, "unverified");
assert.equal(v2Reads, 1);
await assert.rejects(Gov.prototype.successCharterStatus.call(statusClient, "wrong-group", expectedV2.charterHash));
const invalidRollClient = {
  ...statusClient, c: { issue: "rho:id:fixture" },
  read: async () => ({ ...v2Raw, voters: { [group[0].addr]: false } }),
} as unknown as InstanceType<typeof Gov>;
await assert.rejects(Gov.prototype.successCharterStatus.call(invalidRollClient, expectedV2.groupId, expectedV2.charterHash), /roll/);
console.log("PASS: RhoGov v2 status dispatch makes one read and leaves evidence pending");

let previewReads = 0;
const v2PreviewClient = {
  group: async (gid: string) => {
    assert.equal(gid, expectedV2.groupId);
    previewReads++;
    return { members: group };
  },
} as unknown as InstanceType<typeof Gov>;
await assert.rejects(Gov.prototype.previewSuccessCharterV2.call(v2PreviewClient,
  { ...signedV2, charterHash: "f".repeat(64) }), /charter hash/);
assert.equal(previewReads, 0);
const planV2 = await Gov.prototype.previewSuccessCharterV2.call(v2PreviewClient, signedV2);
assert.equal(planV2.status, "preview");
assert.equal(planV2.proposalId, v2Id);
assert.equal(planV2.title, v2Observation.title);
assert.equal(previewReads, 1);
console.log("PASS: RhoGov v2 validates before group read and previews exact policy without a write");
