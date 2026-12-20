import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { revAddressOf } from "../src/chain/keys";
import { buildCharterV2, charterReferenceV2 } from "../src/chain/charter-protocol-v2.js";
import { projectRhoGovLegacyCharter } from "../src/chain/success-charter-v2";
import { auditRhoGovCharterPolicyV2 } from "../src/chain/success-charter-v2-audit";
import { proposalId } from "../src/chain/success-charter";

const vector = JSON.parse(readFileSync(new URL("../contract/success-charter-1-vector.json", import.meta.url), "utf8"));
const disposableKey = "01".repeat(32);
const key = new Uint8Array(32).fill(1);
const pub = secp256k1.getPublicKey(key,true);
const hex = (bytes: Uint8Array) => Array.from(bytes,v=>v.toString(16).padStart(2,"0")).join("");
const address = revAddressOf(disposableKey);
const voters = [address,revAddressOf("02".repeat(32)),revAddressOf("03".repeat(32))];
const groupId = vector.content.group.id;
const snapshot = { genesisHash:"a".repeat(64), blockHash:"b".repeat(64), groupUri:"rho:id:groupfixture", issueUri:"rho:id:issuefixture" };
const walletEvidence = { ...snapshot, groupId, members: voters.map((addr,i) => ({ addr, role:i===0 ? "admin" : "member" })) };
const ballotMap = { [address]:["approve"] };
function fixture(numerator: number, denominator: number, signatures?: string[]) {
  const {content,charterHash} = buildCharterV2(vector.content,
    {id:"majority-with-quorum",version:1,settings:{quorum:{numerator,denominator}}},projectRhoGovLegacyCharter);
  const msg = new TextEncoder().encode("qos:success-charter/1:handoff\n"+charterHash+"\n"+vector.content.proposer);
  const sig = secp256k1.sign(sha256(msg),key,{prehash:false,format:"compact"});
  const artifact = {...content,charterHash,signatures:signatures ?? ["sc1:"+vector.content.proposer+":"+hex(pub)+":"+hex(sig)]};
  const id = proposalId(charterHash);
  const observation = { id,gid:groupId,title:charterReferenceV2(artifact,voters,projectRhoGovLegacyCharter).title,
    status:"closed",mode:"approval",options:["approve","reject","abstain"],
    voters,guests:[],rollLog:[],ballots:ballotMap };
  const native = {...snapshot,groupId,proposalId:id,mode:"approval",ballots:ballotMap,weights:{[address]:3},winner:"approve"};
  const issueEvidence = { ...snapshot, groupId, proposalId:id, value:observation };
  return {expected:{groupId,charterHash},observation,snapshot,artifact,walletEvidence,native,issueEvidence};
}

const low = fixture(1,4);
const high = fixture(1,2);
const lowAudit = auditRhoGovCharterPolicyV2(low);
const highAudit = auditRhoGovCharterPolicyV2(high);
assert.equal(lowAudit.status,"pending");
assert.equal(lowAudit.ruleVerified,true);
assert.equal(lowAudit.diagnostic?.finding,"majority");
assert.equal(highAudit.status,"pending");
assert.equal(highAudit.diagnostic?.finding,"no-quorum");
assert.notEqual(low.expected.charterHash,high.expected.charterHash);
const equalAudit = auditRhoGovCharterPolicyV2(fixture(1,3));
assert.equal(equalAudit.diagnostic?.finding,"indeterminate");
assert.match(equalAudit.diagnostic && "reason" in equalAudit.diagnostic ? (equalAudit.diagnostic.reason ?? "") : "", /quorum equality/);

for(const without of [
  {...low,artifact:null,native:{}}, {...low,walletEvidence:null,native:{}}, {...low,snapshot:undefined}, {...low,issueEvidence:null},
]){
  const got=auditRhoGovCharterPolicyV2(without);
  assert.equal(got.status,"pending");
  assert.equal(got.ruleVerified,false);
  assert.equal(got.diagnostic,null);
}
assert.equal(auditRhoGovCharterPolicyV2({...low,artifact:null,get native(): never {
  throw new Error("unverified artifact must not read the native observation");
}}).diagnostic,null);
assert.equal(auditRhoGovCharterPolicyV2({...low,native:null}).diagnostic,null);
assert.equal(auditRhoGovCharterPolicyV2({...low,issueEvidence:{...low.issueEvidence,
  value:{...low.observation,status:"open"}}}).diagnostic,null);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,issueEvidence:{...low.issueEvidence,issueUri:"rho:id:otherissue"}}),/issue contract selector/);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,walletEvidence:{...low.walletEvidence,groupUri:"rho:id:othergroup"}}),/wallet contract selector/);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,native:{...low.native,issueUri:"rho:id:otherissue"}}),/native contract selector/);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,walletEvidence:{...low.walletEvidence,blockHash:"c".repeat(64)}}),/wallet snapshot/);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,walletEvidence:{...low.walletEvidence,members:[{addr:address,role:"member"}]}}),/authenticated admin/);
assert.throws(()=>auditRhoGovCharterPolicyV2(fixture(1,2,low.artifact.signatures)),/wallet signature/);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,native:{...low.native,proposalId:high.native.proposalId}}),/proposal or mode/);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,native:{...low.native,genesisHash:"c".repeat(64)}}),/native snapshot/);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,native:{...low.native,ballots:{[address]:["reject"]}}}),/ballot snapshot/);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,native:{...low.native,weights:{[address]:1.25}}}),/native weight/);
assert.throws(()=>auditRhoGovCharterPolicyV2({...low,native:{...low.native,winner:"reject"}}),/native winner/);
const abstention = {[address]:["abstain"]};
const abstentionAudit = auditRhoGovCharterPolicyV2({...low,
  issueEvidence:{...low.issueEvidence,value:{...low.observation,ballots:abstention}},
  native:{...low.native,ballots:abstention,winner:"abstain"}});
assert.equal(abstentionAudit.diagnostic?.finding,"indeterminate");
console.log("PASS: authenticated v2 settings drive pending-only diagnostics; naked references never produce a tally");
