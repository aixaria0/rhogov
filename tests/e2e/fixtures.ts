import { test as base } from "@playwright/test";
import { explore } from "./helpers";
import { queuedExploreFetch } from "../localnet-explore";
import { closeTestContexts } from "./explore-lifecycle";

// browser is worker-scoped. Contexts created manually by an individual test
// do not belong to Playwright's test-scoped context fixture. Do not keep their
// background polls alive for subsequent tests. Contexts already present at
// test entry (including deliberate beforeAll fixtures) retain their owner.
export const test = base.extend<{ closeTestContexts: void }, { queueDirectExplores: void }>({
  queueDirectExplores: [async ({}, use) => {
    const original = globalThis.fetch;
    if (explore) globalThis.fetch = queuedExploreFetch(explore, original);
    try { await use(); } finally { globalThis.fetch = original; }
  }, { scope: "worker", auto: true }],
  closeTestContexts: [async ({ browser }, use) => {
    const existing = new Set(browser.contexts());
    try {
      await use();
    } finally {
      const owned = browser.contexts().filter(ctx => !existing.has(ctx));
      await closeTestContexts(owned);
    }
  }, { auto: true }],
});
