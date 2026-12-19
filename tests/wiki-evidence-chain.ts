// Disposable localnet only. Dev keys have no value outside the test fixture.
import assert from "node:assert/strict";
import { Gov, makeId, type Community } from "../src/chain/gov";
import { revAddressOf } from "../src/chain/keys";
import { readWikiSupermajority } from "../src/chain/wiki-evidence";
import { RNode } from "../src/chain/node";
const node="http://127.0.0.1:40403";
const keys=["0b60b3ffcc43a607e037c3da3c1ed366261d742288abdf92d53cf80b9e3cf98f","13487106542b1c1472c4af4bf29031ecbad42464a82e38b6f0e18a09bbf54f12","babf57fd43a2c5b46596fa24f20e7f4b7892f66c5d0413f146cac2b9ce9ea902"];
const [A,B,C]=keys.map(revAddressOf);
const genesis=await new RNode(node).genesis();
assert.ok(genesis,"missing localnet genesis");
const uris=await Gov.install(node,keys[0],undefined,{genesis});
const c:Community={name:"wiki evidence",node,chain:genesis,...uris};
const [alice,bob,carol]=keys.map(k=>new Gov(c,()=>k));
const gid="council-"+makeId("wiki");
const chambers=[gid+".users",gid+".dev"];
for(const g of [gid,...chambers]){
  await alice.createGroup(g,g,"open");
  await bob.join(g,"Bob");await carol.join(g,"Carol");
}
await alice.openIssue(gid+".weights",gid,"Power","estimate",chambers,[A,B,C]);
await alice.cast(gid+".weights",[chambers[0]+"=50",chambers[1]+"=50"]);
const iid=makeId("hash vote"), a="a".repeat(64), b="b".repeat(64);
await alice.openIssue(iid,gid,"Hash candidates","approval",[a,b],[A,B,C]);
for(const g of chambers){
  await alice.rate(g,B,4);
  await carol.delegate(g,B,iid);
}
await alice.cast(iid,[b]);await bob.cast(iid,[a]);
let evidence=await readWikiSupermajority(c,iid);
assert.equal(evidence.snapshot.chambers.length,2);
for(const ch of evidence.snapshot.chambers){
  assert.equal(ch.outcome!.weights[A],6);
  assert.equal(ch.outcome!.weights[B],6);
}
assert.equal(evidence.verdict.passed,false);
assert.equal(evidence.verdict.scores[a],0.5);
const first=evidence.blockHash;
await alice.cast(iid,[a]);
evidence=await readWikiSupermajority(c,iid);
assert.notEqual(evidence.blockHash,first);
assert.equal(evidence.verdict.winner,a);
assert.deepEqual(evidence.verdict.minorities,[b]);
await carol.cast(iid,[b]);
evidence=await readWikiSupermajority(c,iid);
for(const ch of evidence.snapshot.chambers){
  assert.equal(ch.outcome!.weights[B],5);
  assert.equal(ch.outcome!.weights[C],1);
}
assert.equal(evidence.verdict.winner,a);
console.log("PASS: pinned native trust, liquid delegation, two chambers, direct ballot override and minority hash");
