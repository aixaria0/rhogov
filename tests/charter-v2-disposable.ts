// GitHub Actions only, scoped to the fresh private runner chain.
// Receiver and TLS wrapper bind literally to loopback. No production key/pin.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {createServer} from "node:https";
import {join, resolve} from "node:path";
import type {AddressInfo} from "node:net";
import {secp256k1} from "@noble/curves/secp256k1.js";
import {sha256} from "@noble/hashes/sha2.js";
import {buildCharterV2} from "../src/chain/charter-protocol-v2.js";
import {attestReviewedRhoGovCharterV2, inspectReviewedRhoGovCharterV2, openReviewedRhoGovCharterV2} from "../src/chain/charter-v2-http.js";
import type {CharterV2JournalEnvironment} from "../src/chain/charter-v2-journal.js";
import {hex, publicKeyOf, revAddressOf, signDeployData, unhex} from "../src/chain/keys.js";
import {decode} from "../src/chain/node.js";
import * as core from "../src/chain/rgov-core.js";
import {planRhoGovV2Preview, projectRhoGovLegacyCharter} from "../src/chain/success-charter-v2.js";

assert.equal(process.env.GITHUB_ACTIONS,"true");
const fixtureRef="dc7c94828968e61856661b7b327434c0feb30f5b";
const pin="2f762a949f612030a23e837ea4627927fe0e5173";
assert.equal(process.env.RHOGOV_D1_SOURCE,pin);
assert.match(process.env.RHOGOV_D1_BINARY_SHA256 ?? "",/^[a-f0-9]{64}$/);
assert.match(process.env.RHOGOV_EXPECTED_HEAD ?? "",/^[a-f0-9]{40}$/);
const workspace=resolve(process.env.GITHUB_WORKSPACE ?? "");
const temp=join(resolve(process.env.RUNNER_TEMP ?? ""), "rhogov-charter-d1");
assert.equal(resolve(process.cwd()),workspace);
assert.equal(process.env.NODE_EXTRA_CA_CERTS,join(temp,"fixture.cert.pem"));
const direct=new URL("http://127.0.0.1:40403");
const permitted = /^\/api\/(?:status|v1\/shards|blocks\/\d+\/\d+|explore-deploy-by-block-hash|deploy|v1\/(?:deploy-status|deploy-settlement)\/[a-f0-9]+)$/;
const key=readFileSync(join(workspace,".d1-fixture/scripts/localnet/pk.txt"),"utf8").split("\n")
  .find(x=>x.startsWith("deployer="))?.split("=")[1]?.trim() ?? "";
assert.match(key,/^[a-f0-9]{64}$/);
const addr=revAddressOf(key), deployer=publicKeyOf(key);
const sha=(x:string|Uint8Array)=>createHash("sha256").update(x).digest("hex");
const report = {
  schema:"rhogov-charter-d1-http-ci/1",
  scope:"exact source, single disposable Actions node plus loopback TLS, module-level only",
  claims:{productionPin:false,browserUi:false,consensus:false,ratification:false,registryAttestation:false},
  head:process.env.RHOGOV_EXPECTED_HEAD, source:pin, fixtureRef, binarySha256:process.env.RHOGOV_D1_BINARY_SHA256,
  stages:[] as Record<string,unknown>[],
};
function stage(name:string, data:Record<string,unknown>={}) {
  report.stages.push({name,...data});
  console.log("D1",name);
}
const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const directFetch=async(path:string,options:RequestInit={})=>{
  assert.match(path,permitted);
  return fetch(new URL(path,direct),{...options,redirect:"error",credentials:"omit",signal:AbortSignal.timeout(10_000)});
};
async function get(path:string) {
  const r=await directFetch(path);
  if(!r.ok) throw Error(path+" returned "+r.status);
  return r.json();
}
async function carried(sig:string) {
  let stage = "not-observed";
  for(let i=0;i<60;i++){
    const settled=await get("/api/v1/deploy-settlement/"+sig).catch(()=>null);
    if (settled?.deployId===sig && typeof settled.stage==="string") stage=settled.stage;
    const state=await get("/api/v1/deploy-status/"+sig).catch(()=>null);
    if (state?.ProcessedWithError) throw Error("Disposable execution failed; settlement stage: "+stage);
    const success=state?.ProcessedWithSuccess;
    if (success) {
      const blockHash=success.block?.blockHash;
      assert.match(blockHash ?? "",/^[a-f0-9]{64}$/);
      if (settled?.deployId===sig && settled.blockHash) assert.equal(settled.blockHash,blockHash);
      assert(Array.isArray(success.deployResult));
      // Carrying plus the exact pinned Issue/4 read are the fixture's claim.
      // This same-node settlement observation is not an independent finality proof.
      return {blockHash:blockHash as string, values:success.deployResult.map(decode) as unknown[], reportedSettlementStage:stage};
    }
    await pause(1_000);
  }
  const node=await get("/api/status").catch(()=>null);
  throw Error("Disposable node did not report successful carrying: "+JSON.stringify({
    stage,height:node?.latestBlockNumber,proposeOnDeploy:node?.proposeOnDeploy,autopropose:node?.autopropose
  }));
}
const status=await get("/api/status");
assert.equal(status.shardId,"/root");
assert.equal(status.networkId,"rhogov-charter-ci");
assert.equal(status.syncPhase,"running");
assert.equal(status.proposeOnDeploy,true);
assert.equal(status.autopropose,false);
const zero=await get("/api/blocks/0/0");
assert.equal(zero.length,1); assert.equal(zero[0].blockNumber,0);
const genesis=zero[0].blockHash as string;
assert.match(genesis,/^[a-f0-9]{64}$/);
let lastTime=0, bootstrapPosts=0;
async function bootstrap(term:string) {
  const current=await get("/api/status");
  const data={term:"new return in {\n"+term+"\n}",timestamp:lastTime=Math.max(Date.now(),lastTime+1),
    phloPrice:Math.max(1,current.minPhloPrice),phloLimit:8_000_000,
    validAfterBlockNumber:Math.max(0,current.latestBlockNumber-1),shardId:status.shardId};
  const signed=signDeployData(data,key,genesis);
  bootstrapPosts++;
  const result=await directFetch("/api/deploy",{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({data,...signed,sigAlgorithm:"secp256k1"})});
  assert.equal(result.status,200);
  assert.equal(await result.json(),"Success!\nDeployId is: "+signed.signature);
  const observed=await carried(signed.signature);
  return { ...observed, signature:signed.signature };
}
const groupCode=core.installGroupProgram(), issueCode=core.installIssueProgram();
const groupInstall=await bootstrap(groupCode), issueInstall=await bootstrap(issueCode);
const installUri=(values:unknown[],kind:"Group"|"Issue")=>{
  const matches=values.flatMap(x=>Array.isArray(x)&& x[0]==="installed" && x[1]===kind ? [x[2]] : []);
  assert.equal(matches.length,1);
  const addr=matches[0] as string; assert.match(addr,/^rho:id:[a-z0-9]+$/);
  return addr;
};
const groupUri=installUri(groupInstall.values,"Group"), issueUri=installUri(issueInstall.values,"Issue");
const vector=JSON.parse(readFileSync(join(workspace,"contract/success-charter-1-vector.json"),"utf8"));
const gid=vector.content.group.id as string;
await bootstrap(core.writeProgram(groupUri, "self", "create", [JSON.stringify(gid), JSON.stringify(vector.content.group.name), JSON.stringify("open")]));
assert.equal(bootstrapPosts,3);
stage("local D-1 contracts installed and group created",{
  genesis,groupUri,issueUri,build:status.version.node,reportedGroupInstallBlock:groupInstall.blockHash,
  reportedIssueInstallBlock:issueInstall.blockHash,sourcePin:pin,binarySha256:report.binarySha256,
});

let openedPosts=0, upstreamAcks=0, failAck=false;
const postBodies: Array<{sig:string, before:string|null}> = [];
let receiptRoot="";
const readRow=(filename:string)=>{try {return readFileSync(filename,"utf8");}catch(e){
  if ((e as NodeJS.ErrnoException).code==="ENOENT") return null;
  throw e;
}};
const server=createServer({key:readFileSync(join(temp,"fixture.key.pem")),cert:readFileSync(join(temp,"fixture.cert.pem"))},async (incoming,res)=>{
  try {
    assert.equal(incoming.socket.remoteAddress,"127.0.0.1");
    const path=incoming.url ?? "";
    assert.match(path,permitted);
    const isPost=path==="/api/deploy" || path==="/api/explore-deploy-by-block-hash";
    assert.equal(incoming.method,isPost?"POST":"GET");
    let body="";
    if(isPost) for await (const chunk of incoming){
      body+=chunk.toString(); assert(body.length<512*1024,"fixture request budget");
    }
    if(path==="/api/deploy"){
      const seen=JSON.parse(body);
      openedPosts++;
      postBodies.push({sig:seen.signature,before:readRow(join(receiptRoot,"row.json"))});
    }
    const upstream=await directFetch(path,isPost?{method:"POST",headers:{"Content-Type":"application/json"},body}:{});
    const bytes=await upstream.text();
    if(path==="/api/deploy" && upstream.status===200 && JSON.parse(bytes)==="Success!\nDeployId is: "+postBodies.at(-1)?.sig){
      upstreamAcks++;
      if(failAck){ res.destroy(); return; }
    }
    res.writeHead(upstream.status,{"Content-Type":upstream.headers.get("Content-Type") ?? "application/json"});
    res.end(bytes);
  } catch {
    if(!res.headersSent) res.writeHead(502,{"Content-Type":"application/json"});
    res.end(JSON.stringify("Disposable fixture refused request"));
  }
});
await new Promise<void>((done,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",done);});
try{
  const origin="https://127.0.0.1:"+(server.address() as AddressInfo).port;
  const target={origin,networkId:status.networkId,shardId:status.shardId,genesisHash:genesis,
    build:status.version.node,groupUri,issueUri};
  const release={target,sourceCommit:pin,contractDigest:sha(groupCode+"\n"+issueCode)};
  // One-row file-backed simulation of the browser journal: constructed anew on
  // resume. It is not a test of browser storage/crash durability.
  function journal():CharterV2JournalEnvironment {
    const f=join(receiptRoot,"row.json");
    return {
      storage:{getItem:()=>readRow(f),setItem:(_k,value)=>{
        writeFileSync(f+".tmp",value,{mode:0o600});
        renameSync(f+".tmp",f);
      }},
      locks:{request:async <T>(name:string,_o:LockOptions,cb:LockGrantedCallback<T>)=>cb({name,mode:"exclusive"})} as LockManager,
    };
  }
  const options={release,currentTarget:()=>target,fetcher:async(url:RequestInfo|URL,init?:RequestInit)=>{
    assert.equal(new URL(url.toString()).origin,origin);
    assert.equal(init?.redirect,"error");assert.equal(init?.credentials,"omit");
    assert.equal(init?.referrerPolicy,"no-referrer");
    return fetch(url,init);
  }};
  const members=[{addr,role:"admin"}];
  for(const scenario of ["lost-ack","exact-ack"] as const){
    failAck=scenario==="lost-ack";
    receiptRoot=join(temp,scenario);mkdirSync(receiptRoot,{recursive:true,mode:0o700});
    const legacy={...vector.content,objectives:vector.content.objectives.map((o:Record<string,unknown>)=>
      ({...o,title:"Hosted D-1 charter fixture: "+scenario}))};
    const built=buildCharterV2(legacy,{id:"majority-with-quorum",version:1,settings:{quorum:{numerator:1,denominator:4}}},
      projectRhoGovLegacyCharter);
    const sig=secp256k1.sign(sha256(new TextEncoder().encode("qos:success-charter/1:handoff\n"+built.charterHash+"\n"+legacy.proposer)),
      unhex(key),{prehash:false,format:"compact"});
    const artifact={...built.content,charterHash:built.charterHash,
      signatures:["sc1:"+legacy.proposer+":"+hex(secp256k1.getPublicKey(unhex(key),true))+":"+hex(sig)]};
    const plan=planRhoGovV2Preview(artifact,members);
    const req={target,groupId:gid,proposalId:plan.proposalId};
    const input={artifact,members,target,phloLimit:2_000_000,phloPrice:Math.max(1,status.minPhloPrice),deployer};
    const before=await attestReviewedRhoGovCharterV2(req,options);
    assert.equal(before.issuePresence,"absent-at-observed-block");
    let reviewed="";
    const baseline=openedPosts, acknowledgements=upstreamAcks;
    const result=await openReviewedRhoGovCharterV2(input,async term=>{
      reviewed=term; assert(term.includes(plan.proposalId)); return true;
    },()=>key,journal(),options);
    assert.equal(result.reason,failAck?"unconfirmed-send":"acknowledged");
    assert.ok("receipt" in result);
    assert.equal(openedPosts,baseline+1);
    assert.equal(upstreamAcks,acknowledgements+1);
    const retained=result.receipt;
    const sent=postBodies.at(-1)!;
    assert.equal(retained.signed.data.term,reviewed);
    assert.equal(sent.sig,retained.signed.signature);
    assert.equal(JSON.parse(sent.before ?? "{}").signed?.signature,sent.sig);
    const replay=await openReviewedRhoGovCharterV2(input,async ()=>{throw Error("existing receipt must not prompt");},
      ()=>{throw Error("existing receipt must not access key");},journal(),options);
    assert.equal(replay.reason,"existing-receipt");
    assert.equal(openedPosts,baseline+1);
    const landed=await carried(sent.sig);
    assert(landed.values.some(v=>Array.isArray(v)&&v[0]==="opened"&&v[1]===plan.proposalId&&v[2]===gid));
    const inspected=await inspectReviewedRhoGovCharterV2(input,retained,options);
    assert.equal(inspected.status,"pending");
    assert.equal(inspected.reason,"matching-reference-unverified");
    const after=await attestReviewedRhoGovCharterV2(req,options);
    assert.equal(after.issuePresence,"present-at-observed-block");
    assert.equal(openedPosts,baseline+1);
    stage(scenario,{postCount:openedPosts-baseline,receiptPersistedBeforePost:true,noResend:true,
      preReadBlock:before.blockHash,reportedOpeningBlock:landed.blockHash,
      postReadBlock:after.blockHash,proposalId:plan.proposalId,readBack:inspected.reason,
      reportedSettlementStage:landed.reportedSettlementStage,
      reviewedTermSha256:sha(reviewed)});
  }
} finally {
  await new Promise<void>((done,reject)=>server.close(e=>e?reject(e):done()));
  const output=JSON.stringify(report,null,2)+"\n";
  writeFileSync("rhogov-charter-d1-evidence.json",output);
  writeFileSync("rhogov-charter-d1-evidence.SHA256SUMS",sha(output)+"  rhogov-charter-d1-evidence.json\n");
}
