// Browser-level admission fault injection. Governance data is read from a real
// disposable community; only the selected Explore admission replies are injected.
import { expect, test, type Browser } from "@playwright/test";
import { generateKey } from "../../src/chain/keys";
import { RNode } from "../../src/chain/node";
import { readProgram } from "../../src/chain/rgov-core.js";
import { parseInvite } from "../../src/state";
import { APP, NODE, onboard, person, startCommunity } from "./helpers";
import { seed } from "./helpers-audit";

test("temporary Explore pressure recovers; persistent pressure keeps the community", async ({ browser }, testInfo) => {
  const installer = await person(browser, "Admission installer");
  const contexts = [installer.context()];
  try {
    await onboard(installer, "Alice");
    const name = `Admission ${Date.now()}`;
    const parsed = parseInvite(await startCommunity(installer, name));
    expect(parsed).not.toBeNull();
    const genesis = await new RNode(NODE).genesis();
    expect(genesis).toMatch(/^[a-f0-9]{64}$/i);
    const c = { ...parsed!, chain: genesis! };
    // Prevent the installer from continuing to poll while the read-only probes run.
    await installer.context().close();
    contexts.pop();

    const target = readProgram(c.group, "groups");
    async function reader(browser: Browser, mode: "transient" | "persistent") {
      const page = await person(browser, mode);
      contexts.push(page.context());
      // Real chain identity and contracts, a new unfunded reader, no name claim.
      await seed(page, { key: generateKey(), name: "", communities: [c], active: c.group });
      const attempts: { path: string; body: unknown; at: number; injected: number | null }[] = [];
      let refuse = true;
      let writes = 0;
      await page.route("**/api/deploy", async route => {
        if (route.request().method() === "POST") { writes++; await route.abort(); }
        else await route.continue();
      });
      await page.route(/\/api\/explore-deploy(?:-by-block-hash)?$/, async route => {
        if (route.request().method() !== "POST") { await route.continue(); return; }
        const body = route.request().postDataJSON();
        if ((typeof body === "string" ? body : body?.term) !== target) { await route.continue(); return; }
        const status = refuse && (mode === "persistent" || attempts.length === 0)
          ? (mode === "transient" ? 429 : 503) : null;
        attempts.push({ path: new URL(route.request().url()).pathname, body, at: Date.now(), injected: status });
        if (status === null) { await route.continue(); return; }
        await route.fulfill({
          status,
          headers: { "content-type": "application/json", "access-control-allow-origin": "*", "retry-after": "1" },
          body: JSON.stringify(status === 429
            ? "explore execution budget exhausted"
            : "resource state throttled: headroom below the throttle floor"),
        });
      });
      await page.goto(APP + "#/");
      return { page, attempts, restore: () => { refuse = false; }, writes: () => writes };
    }

    const transient = await reader(browser, "transient");
    const live = (page: typeof transient.page) => page.getByRole("heading", { name: "Your groups", exact: true });
    const danger = (page: typeof transient.page) => page.locator("main .callout.danger");
    await expect(live(transient.page)).toBeVisible({ timeout: 120_000 });
    await expect(danger(transient.page)).toHaveCount(0);
    expect(transient.attempts.length).toBeGreaterThanOrEqual(2);
    expect(transient.attempts[0].injected).toBe(429);
    expect(transient.attempts[1].injected).toBeNull();
    expect(transient.attempts[1].path).toBe(transient.attempts[0].path);
    expect(transient.attempts[1].body).toEqual(transient.attempts[0].body);
    expect(transient.attempts[1].at - transient.attempts[0].at).toBeGreaterThanOrEqual(950);
    expect(transient.writes()).toBe(0);
    await transient.page.context().close();
    contexts.pop();

    const persistent = await reader(browser, "persistent");
    const card = danger(persistent.page);
    await expect(card).toContainText("Node too busy to read right now");
    await expect(card).toContainText("at capacity or under resource pressure");
    await expect(card.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    await expect(card.getByRole("button", { name: "Change network address" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: `Forget ${name}` })).toHaveCount(0);
    expect(persistent.attempts).toHaveLength(3);
    for (const attempt of persistent.attempts) {
      expect(attempt.injected).toBe(503);
      expect(attempt.path).toBe(persistent.attempts[0].path);
      expect(attempt.body).toEqual(persistent.attempts[0].body);
    }
    expect(persistent.attempts[1].at - persistent.attempts[0].at).toBeGreaterThanOrEqual(950);
    expect(persistent.attempts[2].at - persistent.attempts[1].at).toBeGreaterThanOrEqual(1950);
    const stored = await persistent.page.evaluate(() => JSON.parse(localStorage.getItem("rhogov:communities") ?? "[]"));
    expect(stored).toContainEqual(expect.objectContaining({ name, group: c.group, chain: genesis }));
    persistent.restore();
    await card.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(live(persistent.page)).toBeVisible({ timeout: 120_000 });
    await expect(card).toHaveCount(0);
    expect(persistent.attempts.slice(3).some(x => x.injected === null)).toBe(true);
    expect(persistent.writes()).toBe(0);

    const evidence = {
      node: NODE, genesis, group: c.group, transient: transient.attempts.map(({ path, at, injected }) => ({ path, at, injected })),
      persistent: persistent.attempts.map(({ path, at, injected }) => ({ path, at, injected })),
      readerDeployPosts: transient.writes() + persistent.writes(), result: "recovered",
      faultInjection: "selected browser Explore replies only; successful reads use the real node",
    };
    console.log("Explore admission browser evidence:", JSON.stringify(evidence));
    await testInfo.attach("explore-admission-evidence", { body: JSON.stringify(evidence, null, 2), contentType: "application/json" });
  } finally {
    for (const ctx of contexts.reverse()) await ctx.close();
  }
});
