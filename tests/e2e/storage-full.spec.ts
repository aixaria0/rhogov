// localStorage is shared by every app at the same site (quantum-os sits beside
// rhogov on rhovision-org.github.io). When it is full, setting up a key used to
// work until the next reload and then be gone. Now it is kept in IndexedDB.
import { expect } from "@playwright/test";
import { test } from "./fixtures";
import { APP, onboard, person, startCommunity } from "./helpers";

const ALICE = "1111bn92xHbttqWHEXqD8PiykFxgeUjizzquT6JRePj2pAoHFAuiK";

test("a full localStorage doesn't lose your identity on reload", async ({ browser }) => {
  const page = await person(browser, "Alice");
  await page.goto(APP);
  await page.evaluate(() => {
    // Fill the site's storage, as another app's rooms might.
    const chunk = "x".repeat(100_000);
    for (let i = 0; ; i++) { try { localStorage.setItem("qos-chat-" + i, chunk); } catch { break; } }
    let s = "";
    for (const step of [10_000, 100, 1]) {
      try { for (;;) { localStorage.setItem("qos-pad", s + "x".repeat(step)); s += "x".repeat(step); } } catch { /* full at this step */ }
    }
  });
  await onboard(page, "Alice");
  expect(await page.evaluate(() => localStorage.getItem("rhogov:key"))).toBeNull();

  // A signed install must have a durable receipt before submission. Filling
  // localStorage must preserve identity without weakening this fail-closed rule.
  let deploys = 0;
  const deployRoute = "**/api/deploy";
  await page.route(deployRoute, async route => {
    deploys++;
    await route.abort();
  });
  await page.getByRole("button", { name: "Start a new community" }).click();
  await page.getByPlaceholder("e.g. RChain Cooperative").fill("Full storage");
  await page.getByRole("button", { name: "Start community" }).click();
  await expect(page.getByText(/couldn't keep a note of the signature, so nothing was sent/)).toBeVisible();
  expect(deploys, "no deploy without a durable receipt").toBe(0);
  await page.reload();
  // Step three is only offered with the restored key; no new key was entered.
  await expect(page.getByRole("button", { name: "Use another" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start a new community" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("rhogov:key"))).toBeNull();

  // Free only the synthetic filler. The restored identity can now install safely.
  await page.evaluate(() => { localStorage.removeItem("qos-pad"); localStorage.removeItem("qos-chat-0"); });
  await page.unroute(deployRoute);
  await startCommunity(page, "Full storage");
  await page.goto(APP + "#/account");
  await page.reload();
  await expect(page.getByText(ALICE, { exact: true })).toBeVisible();
  await expect(page.locator(".foot")).toContainText("Alice");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("reloading on the setup page, already set up, lands on Home", async ({ browser }) => {
  const page = await person(browser, "Alice");
  await onboard(page, "Alice");
  await startCommunity(page, "Reload on setup");
  await page.goto(APP + "#/welcome");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hello, Alice" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#/");
});
