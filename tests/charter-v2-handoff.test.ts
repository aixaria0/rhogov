// Injected fixtures only. This module is invoked by hosted CI, not on a live chain.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {secp256k1} from "@noble/curves/secp256k1.js";
import {sha256} from "@noble/hashes/sha2.js";
import {buildCharterV2} from "../src/chain/charter-protocol-v2.js";
import {projectRhoGovLegacyCharter,planRhoGovV2Preview} from "../src/chain/success-charter-v2";
import {handoffRhoGovCharterV2,inspectRhoGovCharterV2Handoff,type V2Observed,type V2Target} from "../src/chain/charter-v2-handoff";
import {publicKeyOf,revAddressOf,verifyD1DeployData,unhex,hex,signLegacyDeployData} from "../src/chain/keys";
import type {CharterV2JournalEnvironment,CharterV2SignedReceipt} from "../src/chain/charter-v2-journal";

const v=JSON.parse(readFileSync(new URL("../contract/success-charter-1-vector.json",import.meta.url),"utf8"));
const key="01".repeat(32), deployer=publicKeyOf(key), addr=revAddressOf(key);
const built=buildCharterV2(v.content,{id:"majority-with-quorum",version:1,settings:{quorum:{numerator:1,denominator:4}}},projectRhoGovLegacyCharter);
const s=secp256k1.sign(sha256(new TextEncoder().encode("qos:success-charter/1:handoff\n"+built.charterHash+"\n"+v.content.proposer)),
  unhex(key),{prehash:false,format:"compact"});
const artifact={...built.content,charterHash:built.charterHash,
  signatures:["sc1:"+v.content.proposer+":"+hex(secp256k1.getPublicKey(unhex(key),true))+":"+hex(s)]};
const members=[{addr,role:"admin"}];
const target={origin:"https://fixture.invalid",networkId:"fixture",shardId:"/fixture",genesisHash:"a".repeat(64),
  build:"fixture-d1",groupUri:"rho:id:group",issueUri:"rho:id:issue"};
const input={artifact,members,target,phloPrice:1,phloLimit:5,deployer};
const group={id:v.content.group.id,members};
const seen:V2Observed={target,signing:"d1",acceptsDeploys:true,topologyGenesis:target.genesisHash,
  blockZeroGenesis:target.genesisHash,height:8,minPhloPrice:1,issue:null,group};
const p=planRhoGovV2Preview(artifact,members);
function fixture(){
  const rows=new Map<string,string>();
  const journal:CharterV2JournalEnvironment={
    storage:{getItem:k=>rows.get(k)??null,setItem:(k,v)=>{rows.set(k,v);}},
    locks:{request:async <T>(name:string,_options:LockOptions,cb:LockGrantedCallback<T>):Promise<T>=>cb({name,mode:"exclusive"})} as LockManager,
  };
  return {rows,journal};
}
const ticker=(review?:(term:string)=>Promise<boolean>)=>Object.assign((_message:string)=>{}, {review});
let reads=0,sends=0,keyReads=0,reviewed="";
const retrieveKey=()=>{keyReads++;return key;};
const read=async()=>{reads++;return seen;};
const refuseSend=async()=>{sends++;throw Error("lost acknowledgement");};
await assert.rejects(handoffRhoGovCharterV2(input,ticker(),retrieveKey,fixture().journal,{read,sendExactlyOnce:refuseSend}),/review/i);
await assert.rejects(handoffRhoGovCharterV2(input,ticker(async()=>false),retrieveKey,fixture().journal,{read,sendExactlyOnce:refuseSend}),/confirmation/i);
assert.deepEqual([reads,sends,keyReads],[0,0,0]);
const approve=ticker(async term=>{reviewed=term; assert.match(term,/fixture-d1/);return true;});
await assert.rejects(handoffRhoGovCharterV2(input,approve,retrieveKey,fixture().journal,
  {read:async()=>({...seen,topologyGenesis:"b".repeat(64)}),sendExactlyOnce:refuseSend}),/D-1/);
await assert.rejects(handoffRhoGovCharterV2(input,approve,retrieveKey,fixture().journal,
  {read:async()=>({...seen,group:{id:group.id,members:[{addr,role:"member"}]}}),sendExactlyOnce:refuseSend}),/authority/);
assert.deepEqual([sends,keyReads],[0,0]);

const hold=fixture();
const sent:Array<{target:V2Target,receipt:CharterV2SignedReceipt,persisted:boolean}>=[];
const attempt=await handoffRhoGovCharterV2(input,approve,retrieveKey,hold.journal,{read,sendExactlyOnce:async(t,r)=>{
  sends++;
  sent.push({target:t,receipt:r,persisted:[...hold.rows.values()].some(x=>JSON.parse(x).signed?.signature===r.signed.signature)});
  throw Error("lost acknowledgement");
}});
assert.equal(sent.length,1);
const observedSend=sent[0];
assert.equal(observedSend.target.origin,target.origin);
assert.equal(observedSend.receipt.signed.data.term,reviewed);
assert.equal(observedSend.receipt.signed.data.validAfterBlockNumber,7);
assert.equal(observedSend.persisted,true);
const signed=observedSend.receipt.signed;
assert.equal(verifyD1DeployData(signed.data,deployer,signed.signature,target.genesisHash),true);
assert.equal(verifyD1DeployData(signed.data,deployer,signLegacyDeployData(signed.data,key).signature,target.genesisHash),false);
assert.equal(attempt.status,"unknown");
assert.equal(attempt.reason,"unconfirmed-send");
assert.ok("receipt" in attempt);
const before=[reads,sends,keyReads];
const repeated=await handoffRhoGovCharterV2(input,ticker(async()=>{throw Error("existing receipt must not review");}),
  retrieveKey,hold.journal,{read,sendExactlyOnce:refuseSend});
assert.equal(repeated.reason,"existing-receipt");
assert.deepEqual([reads,sends,keyReads],before);
assert.equal((await inspectRhoGovCharterV2Handoff(input,attempt.receipt,{read})).reason,"not-observed-no-resend");
const rawIssue={gid:p.groupId,title:p.title,status:"open",mode:"approval",
  options:["approve","reject","abstain"],voters:Object.fromEntries(p.voters.map(v=>[v,true])),guests:{}};
const issue={...rawIssue,rollLog:[]};
const referenceOnly = await inspectRhoGovCharterV2Handoff(input,attempt.receipt,{read:async()=>({...seen,issue:rawIssue})});
assert.equal(referenceOnly.reason,"matching-reference-unverified");
assert.equal((await handoffRhoGovCharterV2(input,approve,retrieveKey,fixture().journal,
  {read:async()=>({...seen,issue:rawIssue}),sendExactlyOnce:refuseSend})).reason,"existing-reference-unverified");
assert.equal((await inspectRhoGovCharterV2Handoff(input,attempt.receipt,{read:async()=>({...seen,issue})})).reason,"matching-observation");
await assert.rejects(inspectRhoGovCharterV2Handoff(input,attempt.receipt,
  {read:async()=>({...seen,issue:{...issue,title:issue.title+"x"}})}));
assert.equal(sends,1);

const acknowledged=await handoffRhoGovCharterV2(input,approve,retrieveKey,fixture().journal,
  {read,sendExactlyOnce:async(_target,r)=>"Success!\nDeployId is: "+r.signed.signature});
assert.equal(acknowledged.reason,"acknowledged");
const unrelated=await handoffRhoGovCharterV2(input,approve,retrieveKey,fixture().journal,
  {read,sendExactlyOnce:async()=>"Success!\nDeployId is: unrelated"});
assert.equal(unrelated.reason,"unconfirmed-send");
console.log("PASS: strict D-1 V2 approval, persistence, acknowledgement loss and read-only resume (fixture only)");
