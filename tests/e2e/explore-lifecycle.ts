import type { BrowserContext, Route } from "@playwright/test";
import type { localnetExploreQueue } from "../localnet-explore";

type Queue = NonNullable<ReturnType<typeof localnetExploreQueue>>;
type Owner = { stopping: boolean; pending: Set<Promise<void>>; close?: Promise<void> };
const owners = new WeakMap<BrowserContext, Owner>();

function owner(ctx: BrowserContext): Owner {
  let state = owners.get(ctx);
  if (!state) {
    state = { stopping: false, pending: new Set() };
    owners.set(ctx, state);
    ctx.once("close", () => { state!.stopping = true; });
  }
  return state;
}

function cancelled(error: unknown): boolean {
  return /Target page, context or browser has been closed|Fetch response has been disposed|Target closed|Session closed|Frame was detached/i
    .test(error instanceof Error ? error.message : String(error));
}

/** Track the entire route lifetime, not just the network request. */
export async function installExploreRouting(ctx: BrowserContext, queue: Queue) {
  const state = owner(ctx);
  await ctx.route(queue.matches, (route: Route) => {
    const frame = route.request().frame();
    const page = frame.page();
    const closed = () => state.stopping || page.isClosed() || frame.isDetached()
      || ctx.browser()?.isConnected() === false;
    const perform = async () => {
      try {
        if (closed()) { await route.abort(); return; }
        const response = await route.fetch();
        try {
          if (closed()) await route.abort();
          else await route.fulfill({ response });
        } finally {
          await response.dispose();
        }
      } catch (error) {
        // Only known cancellation during actual shutdown is expected.
        // A live route's HTTP/transport failures still fail the test.
        if (!closed() || !cancelled(error)) throw error;
      }
    };
    // A stopping context must not add new work to the admission queue.
    const pending = closed() ? perform() : queue.run(perform);
    state.pending.add(pending);
    return pending.finally(() => { state.pending.delete(pending); });
  });
}

/** Mark every owner first, drain existing callbacks, then dispose sequentially.
 * Keep the interceptor installed until disposal so new polls cannot bypass it.
 */
export async function closeTestContexts(contexts: readonly BrowserContext[]) {
  for (const ctx of contexts) owner(ctx).stopping = true;
  const errors: unknown[] = [];
  for (const ctx of contexts) {
    const state = owner(ctx);
    if (!state.close) {
      state.close = (async () => {
        const settled = await Promise.allSettled([...state.pending]);
        const failures = settled.flatMap(r => r.status === "rejected" ? [r.reason] : []);
        try { await ctx.close(); } catch (error) { failures.push(error); }
        if (failures.length) throw new AggregateError(failures, "Context route drain/close failed");
      })();
    }
    try { await state.close; } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, "Test context teardown failed");
}

export const closeTestContext = (ctx: BrowserContext) => closeTestContexts([ctx]);
