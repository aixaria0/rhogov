import { createServer, type ServerResponse } from "node:http";
import { expect } from "@playwright/test";
import { test } from "./fixtures";
import { installExploreRouting, closeTestContext, closeTestContexts } from "./explore-lifecycle";
import { localnetExploreQueue, queuedExploreFetch } from "../localnet-explore";

for (const closeActive of [false, true]) {
  test(closeActive
    ? "closing an in-flight explore context releases the queue"
    : "a queued exploration is skipped after its context closes", async ({ browser }) => {
    test.setTimeout(30_000);
    let held: ServerResponse | undefined;
    const seen: string[] = [];
    const server = createServer((req, res) => {
      const url = req.url ?? "";
      if (url.startsWith("/api/explore-deploy")) {
        seen.push(url);
        res.setHeader("content-type", "application/json");
        if (url.includes("hold")) { held = res; return; }
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.setHeader("content-type", "text/html");
      res.end("<html><title>explore routing regression</title></html>");
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });

    const base = "http://127.0.0.1:" + (server.address() as { port: number }).port;
    const queue = localnetExploreQueue(base)!;
    let queued = 0;
    const completed: number[] = [];
    const failures: number[] = [];
    const tracked = {
      ...queue,
      run<T>(request: () => Promise<T>) {
        const id = ++queued;
        return queue.run(request).then(value => {
          completed.push(id);
          return value;
        }, error => {
          failures.push(id);
          throw error;
        });
      },
    };
    const directFetch = queuedExploreFetch(tracked, globalThis.fetch);
    const aContext = await browser.newContext();
    const bContext = await browser.newContext();
    try {
      await installExploreRouting(aContext, tracked);
      await installExploreRouting(bContext, tracked);
      const a = await aContext.newPage(), b = await bContext.newPage();
      await a.goto(base);
      await b.goto(base);
      await a.evaluate(() => { void fetch("/api/explore-deploy?hold").catch(() => {}); });
      await expect.poll(() => !!held, { timeout: 5000 }).toBe(true);
      await b.evaluate(() => { void fetch("/api/explore-deploy?queued").catch(() => {}); });
      await expect.poll(() => queued, { timeout: 5000 }).toBe(2);
      const direct = directFetch(base + "/api/explore-deploy?direct");
      expect(queued).toBe(3);
      let disposed = false;
      const closing = closeTestContext(closeActive ? aContext : bContext)
        .then(() => { disposed = true; });
      // Closing must not dispose an active fetch response or release a queued
      // callback before the existing request reaches its terminal state.
      expect(disposed).toBe(false);
      expect(seen).toEqual(["/api/explore-deploy?hold"]);
      held!.end("{}");
      await closing;
      expect(await (await direct).json()).toEqual({ ok: true });

      const survivor = closeActive ? b : a;
      const response = await survivor.evaluate(async () => {
        return await (await fetch("/api/explore-deploy?survivor")).json();
      });
      expect(response).toEqual({ ok: true });
      expect(queued).toBe(4);
      await expect.poll(() => completed.length).toBe(4);
      expect(failures).toEqual([]);
      expect(seen).toEqual([
        "/api/explore-deploy?hold",
        ...(closeActive ? ["/api/explore-deploy?queued"] : []),
        "/api/explore-deploy?direct",
        "/api/explore-deploy?survivor",
      ]);
    } finally {
      if (held && !held.destroyed && !held.writableEnded) held.end("{}");
      try { await closeTestContexts([aContext, bContext]); }
      finally {
        server.closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
      }
    }
  });
}
