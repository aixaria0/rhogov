// Source-shaped in-memory HTTP fixture; no actual request or chain execution.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { buildCharterV2 } from "../src/chain/charter-protocol-v2.js";
import {
  attestReviewedRhoGovCharterV2, inspectReviewedRhoGovCharterV2, openReviewedRhoGovCharterV2,
} from "../src/chain/charter-v2-http.js";
import { openBrowserReviewedCharter, resolveBrowserCharterPin, type BrowserCharterScope } from "../src/chain/charter-v2-browser.js";
import type { CharterV2JournalEnvironment } from "../src/chain/charter-v2-journal.js";
import { hex, publicKeyOf, revAddressOf, unhex, verifyD1DeployData } from "../src/chain/keys.js";
import { planRhoGovV2Preview, projectRhoGovLegacyCharter } from "../src/chain/success-charter-v2.js";

const v = JSON.parse(readFileSync(new URL("../contract/success-charter-1-vector.json", import.meta.url), "utf8"));
const key = "01".repeat(32), deployer = publicKeyOf(key), addr = revAddressOf(key);
const signed = buildCharterV2(v.content, {
  id:"majority-with-quorum",version:1,settings:{quorum:{numerator:1,denominator:4}},
}, projectRhoGovLegacyCharter);
const sig = secp256k1.sign(sha256(new TextEncoder().encode(
  "qos:success-charter/1:handoff\n" + signed.charterHash + "\n" + v.content.proposer
)), unhex(key), { prehash:false, format:"compact" });
const artifact = {...signed.content, charterHash:signed.charterHash,
  signatures:["sc1:"+v.content.proposer+":"+hex(secp256k1.getPublicKey(unhex(key),true))+":"+hex(sig)]};
const members = [{addr, role:"admin"}];
const target = {origin:"https://fixture.invalid", networkId:"fixture", shardId:"/fixture",
  genesisHash:"a".repeat(64), build:"fixture-d1", groupUri:"rho:id:group", issueUri:"rho:id:issue"};
const release = { target, sourceCommit:"b".repeat(40), contractDigest:"c".repeat(64) };
const input = {artifact,members,target,phloPrice:1,phloLimit:5,deployer};
const plan = planRhoGovV2Preview(artifact,members);
const req = {target, groupId:plan.groupId, proposalId:plan.proposalId};
const blockHash = "d".repeat(64), nextBlockHash = "e".repeat(64), height = 7;

const w = (type:string, data:unknown) => ({[type]: {data}});
const str = (value: string) => w("ExprString", value);
const bool = (v:boolean) => w("ExprBool", v);
const obj = (data:Record<string,unknown>) => w("ExprMap", data);
type Mode = "normal" | "wrong-block" | "missing-issue" | "wrong-echo" | "wrong-genesis"
  | "ambiguous-tip" | "head-moves" | "wrong-build" | "lost-ack" | "wrong-ack";
function mocked(mode:Mode) {
  const rows = new Map<string,string>();
  const journal:CharterV2JournalEnvironment = {
    storage:{getItem:k=>rows.get(k)??null,setItem:(k,r)=>{rows.set(k,r);}},
    locks:{request:async <T>(name:string,_options:LockOptions,cb:LockGrantedCallback<T>)=>cb({name,mode:"exclusive"})} as LockManager,
  };
  const status = { networkId:target.networkId, shardId:target.shardId,
    version:{node:mode==="wrong-build"?"other":target.build}, latestBlockNumber:height+1,
    acceptsDeploys:true, minPhloPrice:1, syncPhase:"running" };
  const group = obj({ admins:obj({[addr]:bool(true)}), members:obj({[addr]:obj({role:str("admin")})}) });
  const getBlock = (n:number, h:string) => ({blockNumber:n,blockHash:h});
  const events:{url:URL, init:RequestInit, persisted:string[], phase:string, body:any}[] = [];
  let phase = "unreviewed", statusCount=0, keyCalls=0;
  const fetcher: typeof fetch = async (where,init={}) => {
    const url = new URL(where.toString()), path = url.pathname;
    const body = init.body === undefined ? null : JSON.parse(String(init.body));
    events.push({url,init,persisted:[...rows.values()],phase,body});
    let answer:unknown;
    if (path === "/api/status") { statusCount++; answer=status; }
    else if (path === "/api/v1/shards") answer={primaryShard:target.shardId,shardCount:1,
      shards:[{shardId:target.shardId,primary:true,genesisHash:target.genesisHash,latestBlockNumber:height+1}]};
    else if (path === "/api/blocks/0/0") answer=[getBlock(0,mode==="wrong-genesis"?nextBlockHash:target.genesisHash)];
    else if (path === `/api/blocks/${height}/${height}`) answer =
      mode==="ambiguous-tip" ? [getBlock(height,blockHash),getBlock(height,nextBlockHash)] :
      [getBlock(height,mode==="head-moves"&&statusCount>1?nextBlockHash:blockHash)];
    else if (path === "/api/explore-deploy-by-block-hash") {
      const isIssue = body.term.includes('"issueOf"');
      const seenId = isIssue ? (mode==="wrong-echo"?"not-selected":plan.proposalId) : plan.groupId;
      const parts = [str("charter-v2-read"),str(seenId),bool(!isIssue)];
      if (!isIssue) parts.push(group as typeof parts[number]);
      answer = {block:getBlock(height,mode==="wrong-block"?nextBlockHash:blockHash),replySource:"firstPrivateName",
        expr:isIssue&&mode==="missing-issue"?[]:[w("ExprTuple",parts)]};
    } else if (path === "/api/deploy") {
      if (mode==="lost-ack") throw Error("acknowledgement lost");
      answer="Success!\nDeployId is: "+(mode==="wrong-ack"?"unrelated":body.signature);
    } else throw Error("unexpected fake path " + path);
    const response = new Response(JSON.stringify(answer),{headers:{"Content-Type":"application/json"}});
    return Object.defineProperty(response,"url",{value:url.href});
  };
  const options = {release, currentTarget:()=>target, fetcher};
  const review = async (_text:string)=>{phase="approved";return true;};
  const keyOf = ()=>{keyCalls++; return key;};
  const deployed = ()=>events.filter(e=>e.url.pathname==="/api/deploy");
  return {events,options,journal,review,keyOf,deployed,keyCalls:()=>keyCalls};
}

// Real browser coordination path with an explicitly injected disposable pin and no network.
const browserScope: BrowserCharterScope = {
  node:target.origin,groupUri:target.groupUri,issueUri:target.issueUri,groupId:plan.groupId,
  genesis:target.genesisHash,liveGenesis:target.genesisHash,wallet:addr};
const allowed = {release,groupId:plan.groupId,phloLimit:input.phloLimit,phloPrice:input.phloPrice};
assert.equal(resolveBrowserCharterPin(browserScope),null,"build allowlist remains empty");
assert.deepEqual(resolveBrowserCharterPin(browserScope,[allowed]),allowed);
for (const changed of [
  {node:target.origin+"/other"},{node:"http://fixture.invalid"},{node:target.origin+"?x"},
  {liveGenesis:""},{liveGenesis:nextBlockHash},{genesis:nextBlockHash},
  {groupUri:"rho:id:wronggroup"},{issueUri:"rho:id:wrongissue"},{groupId:"different"},{wallet:""},
]) assert.equal(resolveBrowserCharterPin({...browserScope,...changed},[allowed]),null);
assert.equal(resolveBrowserCharterPin(browserScope,[allowed,allowed]),null,"ambiguous registry entries never enable");

const blocked = () => { throw new Error("wrong/unconfigured target reached a privileged hook"); };
await assert.rejects(openBrowserReviewedCharter(artifact,plan,{
  current:()=>browserScope,readMembers:blocked,key:blocked,journal:blocked,review:blocked,
}),/No reviewed D-1 charter destination/);
await assert.rejects(openBrowserReviewedCharter(artifact,plan,{
  current:()=>({...browserScope,issueUri:"rho:id:wrongissue"}),readMembers:blocked,
  key:blocked,journal:blocked,review:blocked,
},{allowlist:[allowed]}),/No reviewed D-1 charter destination/);

const browserCancel = mocked("normal");
let shownCancel = 0, writesCancel = 0;
const cancelResult = await openBrowserReviewedCharter(artifact,plan,{
  current:()=>browserScope,readMembers:async()=>members,key:browserCancel.keyOf,
  journal:()=>({...browserCancel.journal,storage:{getItem:()=>null,setItem:()=>{ writesCancel++; }}}),
  review:async (displayed)=>{
    shownCancel++; assert.equal(displayed.plan.title,plan.title);
    assert.equal(displayed.node,target.origin); assert.equal(displayed.sourceCommit,release.sourceCommit);
    assert(displayed.exactTerm.includes(plan.proposalId)); return false;
  },
},{allowlist:[allowed],fetcher:browserCancel.options.fetcher});
assert.equal(cancelResult.status,"cancelled");
assert.equal(shownCancel,1);
assert.equal(browserCancel.keyCalls(),1,"only public-identity derivation, no signing key acquisition");
assert.equal(writesCancel,0);
assert.equal(browserCancel.events.length,0);

const browserPost = mocked("normal");
let exactBrowser = "";
const browserResult = await openBrowserReviewedCharter(artifact,plan,{
  current:()=>browserScope,readMembers:async()=>members,key:browserPost.keyOf,journal:()=>browserPost.journal,
  review:async displayed=>{
    exactBrowser=displayed.exactTerm;
    assert.equal(displayed.wallet,addr);
    assert.equal(displayed.genesisHash,target.genesisHash);
    return browserPost.review(exactBrowser);
  },
},{allowlist:[allowed],fetcher:browserPost.options.fetcher});
assert.equal(browserResult.reason,"acknowledged");
assert.equal(browserPost.deployed().length,1);
assert.equal(browserPost.deployed()[0].body.data.term,exactBrowser);

const plain=mocked("normal");
const read=await attestReviewedRhoGovCharterV2(req,plain.options);
assert.equal(read.blockNumber,height);
assert.equal(read.blockHash,blockHash);
assert.equal(read.scope,"same-node-reported-identity-and-pinned-post-state");
assert.equal(read.issuePresence,"absent-at-observed-block");
assert.equal(plain.deployed().length,0);
assert.equal(plain.keyCalls(),0);

const refused=mocked("normal");
await assert.rejects(openReviewedRhoGovCharterV2(input,async()=>false,refused.keyOf,refused.journal,refused.options),/confirmation/i);
assert.equal(refused.events.length,0);
assert.equal(refused.keyCalls(),0);

for (const mode of ["wrong-block","missing-issue","wrong-echo","wrong-genesis","ambiguous-tip","wrong-build"] as const) {
  const m=mocked(mode);
  await assert.rejects(openReviewedRhoGovCharterV2(input,m.review,m.keyOf,m.journal,m.options),/D-1/);
  assert.equal(m.deployed().length,0,mode);
  assert.equal(m.keyCalls(),0,mode);
}

const changed=mocked("head-moves");
const moved=await openReviewedRhoGovCharterV2(input,changed.review,changed.keyOf,changed.journal,changed.options);
assert.equal(moved.reason,"unconfirmed-send");
assert.ok("receipt" in moved);
assert.equal(changed.deployed().length,0);

const selected=mocked("normal");
await assert.rejects(openReviewedRhoGovCharterV2(input,selected.review,selected.keyOf,selected.journal,
  {...selected.options,currentTarget:()=>({...target,origin:"https://other.invalid"})}),/target changed/);
assert.equal(selected.events.length,0);

for (const mode of ["normal","lost-ack","wrong-ack"] as const) {
  const m=mocked(mode);
  let shown="";
  const result=await openReviewedRhoGovCharterV2(input,async text=>{shown=text; return m.review(text);},m.keyOf,m.journal,m.options);
  assert.equal(result.reason, mode==="normal"?"acknowledged":"unconfirmed-send");
  assert.ok("receipt" in result);
  assert.equal(m.deployed().length,1);
  const attempt=m.deployed()[0];
  // Outside journal callbacks: assertion errors cannot be swallowed as ambiguity.
  assert.equal(attempt.phase,"approved");
  assert.equal(attempt.init.method,"POST");
  assert.deepEqual(attempt.body,result.receipt.signed);
  assert.equal(attempt.body.data.term,shown);
  assert.equal(attempt.body.data.validAfterBlockNumber,height);
  assert.equal(verifyD1DeployData(attempt.body.data,deployer,attempt.body.signature,target.genesisHash),true);
  assert.equal(attempt.persisted.some(row=>JSON.parse(row).signed?.signature===attempt.body.signature),true);
  const networkBefore=m.events.length;
  const second=await openReviewedRhoGovCharterV2(input,m.review,m.keyOf,m.journal,m.options);
  assert.equal(second.reason,"existing-receipt");
  assert.equal(m.events.length,networkBefore);
  const inspected=await inspectReviewedRhoGovCharterV2(input,result.receipt,m.options);
  assert.equal(inspected.reason,"not-observed-no-resend");
  assert.equal(m.deployed().length,1);
  for (const event of m.events) {
    assert.equal(event.url.origin,target.origin);
    assert.equal(event.init.redirect,"error");
    assert.equal(event.init.credentials,"omit");
    assert.equal(event.init.referrerPolicy,"no-referrer");
    assert.equal(event.init.cache,"no-store");
    if (event.url.pathname.includes("explore")) {
      assert.equal(event.body.blockHash,blockHash);
      assert.equal(event.body.usePreStateHash,false);
      assert.match(event.body.term,/charter-v2-read-unavailable/);
    }
  }
}
console.log("PASS: pinned D-1 HTTP charter path, approval, ambiguity, receipt readback; fixture only");
