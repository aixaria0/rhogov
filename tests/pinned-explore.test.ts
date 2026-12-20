// Offline tests: fetch is replaced throughout; no actual node is contacted.
import assert from "node:assert/strict";
import { test } from "node:test";
import { RNode } from "../src/chain/node";

const base = "https://fixture.invalid";
const hash = "a".repeat(64);
const term = "new return in { return!(1) }";
const route = base + "/api/explore-deploy-by-block-hash";
const node = new RNode(base);

test("pinned explore uses one unsigned post-state read and keeps the returned block", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
    block: { blockHash: hash },
    expr: [{ ExprInt: { data: 1 } }],
  })));
  assert.deepEqual(await node.explorePinnedAt(term, hash), {
    observedBlockHash: hash, readAt: "pinned-block-post-state", values: [1],
  });
  assert.equal(fetch.mock.calls.length, 1);
  const [url, init] = fetch.mock.calls[0].arguments as [string, RequestInit];
  assert.equal(url, route);
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  assert.equal(init.credentials, "omit");
  assert.deepEqual(JSON.parse(String(init.body)), { term, blockHash: hash, usePreStateHash: false });
});

test("pinned explore refuses malformed, missing, or different response provenance", async t => {
  for (const [response, reason] of [
    ["not a record", /Invalid pinned explore response/],
    [{ expr: [] }, /block mismatch/],
    [{ block: { blockHash: "b".repeat(64) }, expr: [] }, /block mismatch/],
    [{ block: { blockHash: hash } }, /Missing pinned explore expressions/],
    [{ block: { blockHash: hash }, expr: {} }, /Missing pinned explore expressions/],
  ] as const) {
    const fetch = t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(response)));
    try {
      await assert.rejects(node.explorePinnedAt(term, hash), reason);
      assert.equal(fetch.mock.calls.length, 1);
      assert.equal(fetch.mock.calls[0].arguments[0], route);
    } finally {
      fetch.mock.restore();
    }
  }
});

test("pinned explore does not fall back when the route is unavailable", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, _init?: RequestInit) =>
    new Response("unknown route", { status: 404 }));
  await assert.rejects(node.explorePinnedAt(term, hash), /unknown route/);
  assert.equal(fetch.mock.calls.length, 1);
  assert.equal(fetch.mock.calls[0].arguments[0], route);
});

test("noncanonical block hashes fail before any read", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, _init?: RequestInit) => {
    throw new Error("must not reach transport");
  });
  await assert.rejects(node.explorePinnedAt(term, "a".repeat(63)), /Invalid pinned explore block hash/);
  await assert.rejects(node.explorePinnedAt(term, "A".repeat(64)), /Invalid pinned explore block hash/);
  assert.equal(fetch.mock.calls.length, 0);
});
