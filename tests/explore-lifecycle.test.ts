import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserContext, Route } from "@playwright/test";
import { installExploreRouting, closeTestContext, closeTestContexts } from "./e2e/explore-lifecycle";
import { localnetExploreQueue, queuedExploreFetch } from "./localnet-explore";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
function fakeContext(name: string, events: string[]) {
  let handler!: (route: Route) => Promise<void>;
  let closed = false;
  let notify = () => {};
  const ctx = {
    once: (_event: string, cb: () => void) => { notify = cb; },
    route: async (_match: unknown, fn: typeof handler) => { handler = fn; },
    browser: () => ({ isConnected: () => true }),
    close: async () => { assert.equal(closed, false, "double close"); closed = true; events.push(name + ":close"); notify(); },
  } as unknown as BrowserContext;
  const issue = (fetch: () => Promise<unknown>) => handler({
    request: () => ({ frame: () => ({ page: () => ({ isClosed: () => closed }), isDetached: () => closed }) }),
    fetch,
    abort: async () => { events.push(name + ":abort"); },
    fulfill: async () => { assert.equal(closed, false); events.push(name + ":fulfill"); },
  } as unknown as Route);
  return { ctx, issue };
}
const fakeResponse = (events: string[], name: string) => ({ dispose: async () => { events.push(name + ":dispose"); } });

test("two-phase teardown drains active work, skips queued/new work and shares the FIFO with direct reads", async () => {
  const events: string[] = [];
  const q = localnetExploreQueue("http://127.0.0.1:40403")!;
  const a = fakeContext("a", events), b = fakeContext("b", events);
  await installExploreRouting(a.ctx, q);
  await installExploreRouting(b.ctx, q);
  const entered = deferred<void>(), held = deferred<unknown>();
  const active = a.issue(async () => { events.push("a:fetch"); entered.resolve(); return held.promise; });
  await entered.promise;
  const queued = b.issue(async () => { throw new Error("queued closing context reached network"); });
  const direct = queuedExploreFetch(q, async () => { events.push("direct:fetch"); return new Response("ok"); });
  const read = direct("http://127.0.0.1:40403/api/explore-deploy");
  const closing = closeTestContexts([a.ctx, b.ctx]);
  await b.issue(async () => { throw new Error("new closing request reached network"); });
  assert.deepEqual(events, ["a:fetch", "b:abort"]);
  held.resolve(fakeResponse(events, "a"));
  await Promise.all([active, queued, closing, read]);
  assert.ok(events.indexOf("a:dispose") < events.indexOf("a:close"));
  assert.ok(events.indexOf("a:dispose") < events.indexOf("direct:fetch"));
  assert.equal(events.filter(e => e === "b:abort").length, 2);
  await closeTestContext(a.ctx);
  assert.equal(events.filter(e => e === "a:close").length, 1);
});

test("a live transport failure stays visible and cannot poison the next queued request", async () => {
  const events: string[] = [];
  const q = localnetExploreQueue("http://localhost:40403")!;
  const a = fakeContext("a", events);
  await installExploreRouting(a.ctx, q);
  await assert.rejects(a.issue(async () => { throw new Error("transport failure"); }), /transport failure/);
  await a.issue(async () => fakeResponse(events, "a"));
  assert.deepEqual(events, ["a:fulfill", "a:dispose"]);
  await closeTestContext(a.ctx);
});

test("non-matching endpoints bypass the queue; public nodes do not get a scheduler", async () => {
  const q = localnetExploreQueue("http://127.0.0.1:40403")!;
  assert.equal(localnetExploreQueue("https://testnet.rhobot.net"), undefined);
  const held = deferred<void>();
  const blocking = q.run(() => held.promise);
  const seen: string[] = [];
  const f = queuedExploreFetch(q, async input => { seen.push(String(input)); return new Response("ok"); });
  const queued = f("http://127.0.0.1:40403/api/explore-deploy-by-block-hash");
  await f("http://127.0.0.1:40403/api/status");
  await f("http://127.0.0.1:40403/api/deploy");
  await f("http://127.0.0.1:40404/api/explore-deploy");
  assert.equal(seen.length, 3);
  held.resolve();
  await Promise.all([blocking, queued]);
  assert.equal(seen.length, 4);
  assert.match(seen[3], /explore-deploy-by-block-hash$/);
});
