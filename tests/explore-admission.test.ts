// Offline HTTP-boundary regressions. No live node or account is used.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chainFailure, exploreAdmissionRefusal } from "../src/chain/errors";
import { NodeError, RNode } from "../src/chain/node";

const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json" },
});
const tip = "1".repeat(64);
const budget = "explore execution budget exhausted";
const capacity = "HTTP in-flight capacity exhausted";
const result = { expr: [{ ExprInt: { data: 42 } }] };
const term = "new ret in { ret!(42) }";

test("429 admission refusal retries the same anchored read and succeeds", async t => {
  const posts: { path: string; body: unknown; at: number }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const path = new URL(input).pathname;
    if (path === "/api/blocks/1") return reply([{ blockHash: tip }]);
    posts.push({ path, body: JSON.parse(String(init?.body)), at: Date.now() });
    return posts.length === 1 ? reply(budget, 429) : reply(result);
  });
  assert.deepEqual(await new RNode("https://retry.test").explore(term), [42]);
  assert.equal(posts.length, 2);
  assert.equal(posts[0].path, "/api/explore-deploy-by-block-hash");
  assert.equal(posts[1].path, posts[0].path);
  assert.deepEqual(posts[0].body, { term, blockHash: tip, usePreStateHash: false });
  assert.deepEqual(posts[1].body, posts[0].body);
  assert.ok(posts[1].at - posts[0].at >= 950, "no immediate retry");
});

test("persistent admission pressure is bounded and becomes the existing busy UI state", async t => {
  const times: number[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const path = new URL(input).pathname;
    if (path === "/api/blocks/1") return reply([{ blockHash: tip }]);
    assert.equal(path, "/api/explore-deploy-by-block-hash");
    times.push(Date.now());
    return times.length === 1 ? reply(capacity, 429) : reply("resource state throttled: headroom below the throttle floor", 503);
  });
  await assert.rejects(new RNode("https://busy.test").explore(term), (e: unknown) => {
    assert.ok(e instanceof NodeError);
    assert.equal(e.httpStatus, 503);
    assert.equal(chainFailure(e.message), "busy");
    assert.match(e.message, /Node too busy to read.*try again/i);
    assert.ok(e.cause instanceof NodeError);
    return true;
  });
  assert.equal(times.length, 3);
  assert.ok(times[1] - times[0] >= 950);
  assert.ok(times[2] - times[1] >= 1950);
});

test("legacy absent by-hash route falls back once; admission retry stays on that endpoint", async t => {
  const posts: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const path = new URL(input).pathname;
    if (path === "/api/blocks/1") return reply([{ blockHash: tip }]);
    posts.push(path);
    if (posts.length === 1) return reply("unknown route", 404);
    assert.equal(JSON.parse(String(init?.body)), term);
    return posts.length === 2 ? reply(budget) : reply(result);
  });
  assert.deepEqual(await new RNode("https://legacy.test").explore(term), [42]);
  assert.deepEqual(posts, ["/api/explore-deploy-by-block-hash", "/api/explore-deploy", "/api/explore-deploy"]);
});

test("contract, execution, transport errors are not retried or relabelled", async t => {
  let attempts = 0;
  let mode: "contract" | "execution" | "transport" = "contract";
  t.mock.method(globalThis, "fetch", async (input: string) => {
    if (new URL(input).pathname === "/api/blocks/1") return reply([{ blockHash: tip }]);
    attempts++;
    if (mode === "transport") throw new Error("Failed to fetch");
    return mode === "contract" ? reply("invalid term", 400) : reply("execution failed", 500);
  });
  const node = new RNode("https://other.test");
  await assert.rejects(node.explore(term), /invalid term/);
  assert.equal(attempts, 1);
  mode = "execution";
  await assert.rejects(node.explore(term), /execution failed/);
  assert.equal(attempts, 2);
  mode = "transport";
  await assert.rejects(node.explore(term), /Can't reach the node/);
  assert.equal(attempts, 3);
});

test("a refused signed deploy is not resubmitted by the Explore retry", async t => {
  let deploys = 0;
  t.mock.method(globalThis, "fetch", async (input: string) => {
    switch (new URL(input).pathname) {
      case "/api/status": return reply({ shardId: "/test", minPhloPrice: 1, latestBlockNumber: 1 });
      case "/api/v1/shards": return reply({ primaryShard: "/test", shards: [{ shardId: "/test", genesisHash: tip }] });
      case "/api/blocks/1": return reply([{ blockHash: tip }]);
      case "/api/explore-deploy-by-block-hash": return reply({ expr: [{ ExprInt: { data: 100000000 } }] });
      case "/api/deploy": deploys++; return reply(capacity, 429);
      default: throw new Error("unexpected endpoint");
    }
  });
  await assert.rejects(new RNode("https://writes.test", tip).submit(term, "1".padStart(64, "0")), /HTTP in-flight capacity exhausted/);
  assert.equal(deploys, 1);
});

test("classification distinguishes busy refusal from arbitrary errors and data", () => {
  assert.equal(chainFailure(budget), "busy");
  assert.equal(chainFailure(capacity), "busy");
  assert.equal(exploreAdmissionRefusal("arbitrary execution failure", 500), false);
  assert.equal(exploreAdmissionRefusal("not found", 404), false);
  assert.equal(exploreAdmissionRefusal("contract says throttled"), false);
  assert.equal(exploreAdmissionRefusal(budget, 400), false);
});
