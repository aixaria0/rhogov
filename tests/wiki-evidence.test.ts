import { test } from "node:test";
import assert from "node:assert/strict";
import { RNode } from "../src/chain/node";
import { readWikiSupermajority } from "../src/chain/wiki-evidence";
const h="a".repeat(64), a="b".repeat(64), b="c".repeat(64);
test("strict pinned read never falls back when route is unavailable",async t=>{
  const mock=t.mock.method(globalThis,"fetch",async()=>new Response("not found",{status:404}));
  await assert.rejects(()=>new RNode("http://localhost").exploreAt("new x in {x!(1)}",h),/not found/);
  assert.equal(mock.mock.callCount(),1);
  await assert.rejects(()=>new RNode("http://localhost").exploreAt("x","bad"),/Invalid evidence/);
  assert.equal(mock.mock.callCount(),1);
});
test("adapter reads all terms at one hash, uses native weights, refuses unreadable outcomes",async()=>{
  const n=new RNode("http://localhost");
  n.evidenceAnchor=async()=>h;
  const calls:string[]=[];
  let bad=false;
  n.exploreAt=async(term,hash)=>{
    assert.equal(hash,h); calls.push(term);
    if(term.includes('"issueOf"')) return [{gid:"g",by:"alice",mode:"approval",status:"open",options:[a,b],voters:{alice:true,bob:true},ballots:{alice:[a],bob:[b]},results:{}}];
    if(term.includes('"groups"')) return [["g"]];
    if(term.includes('"groupOf"')) return [{members:{alice:{role:"admin"},bob:{role:"member"}}}];
    if(bad) throw new Error("unavailable");
    return [{mode:"approval",weights:{alice:3,bob:1},ballots:{alice:[a],bob:[b]}}];
  };
  const c={name:"test",node:n.url,group:"rho:id:g",issue:"rho:id:i",inbox:"rho:id:n"};
  const out=await readWikiSupermajority(c,"vote",n);
  assert.equal(out.blockHash,h);assert.equal(out.verdict.winner,a);assert.equal(calls.length,4);
  bad=true;await assert.rejects(()=>readWikiSupermajority(c,"vote",n),/unavailable/);
});

test("departed roll member is excluded from evidence and named in the verdict", async () => {
  const n = new RNode("http://localhost");
  n.evidenceAnchor = async () => h;
  n.exploreAt = async (term, hash) => {
    assert.equal(hash, h);
    if (term.includes('"issueOf"')) return [{ gid: "g", by: "alice", mode: "approval", status: "open",
      options: [a, b], voters: { alice: true, bob: true }, ballots: { alice: [a], bob: [b] }, results: {} }];
    if (term.includes('"groups"')) return [["g"]];
    if (term.includes('"groupOf"')) return [{ members: { alice: { role: "admin" } } }];
    return [{ mode: "approval", weights: { alice: 3 }, ballots: { alice: [a] } }];
  };
  const c = { name: "test", node: n.url, group: "rho:id:g", issue: "rho:id:i", inbox: "rho:id:n" };
  const out = await readWikiSupermajority(c, "vote", n);
  assert.deepEqual(out.verdict.excluded, ["bob"]);
  assert.deepEqual(out.snapshot.eligible, ["alice"]);
  assert.deepEqual(out.snapshot.ballots, { alice: [a] });
  assert.equal(out.finalized, true);
});

test("evidence anchor requires finality and walks back to a finalized block", async t => {
  let anchored = "";
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/blocks/1") return Response.json([{ blockHash: a }]);
    if (path === `/api/is-finalized/${a}`) return Response.json(false);
    if (path === "/api/status") return Response.json({ latestBlockNumber: 2, shardId: "/root" });
    if (path === "/api/blocks/0/2") return Response.json([{ blockNumber: 2, blockHash: a }, { blockNumber: 1, blockHash: b }]);
    if (path === `/api/is-finalized/${b}`) { anchored = b; return Response.json(true); }
    return new Response("not found", { status: 404 });
  });
  assert.equal(await new RNode("http://localhost").evidenceAnchor(), b);
  assert.equal(anchored, b);
});
