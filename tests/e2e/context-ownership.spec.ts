import { expect, type BrowserContext } from "@playwright/test";
import { test } from "./fixtures";

test.describe("manual browser context ownership", () => {
  test.describe.configure({ mode: "serial" });
  let shared: BrowserContext;
  let owned: BrowserContext;

  test.beforeAll(async ({ browser }) => {
    shared = await browser.newContext();
    const page = await shared.newPage();
    await page.goto("data:text/html,<title>shared fixture</title>");
  });
  test.afterAll(async () => { await shared.close(); });

  test("a context opened by an individual test belongs to that test", async ({ browser }) => {
    expect(browser.contexts()).toContain(shared);
    owned = await browser.newContext();
    const page = await owned.newPage();
    await page.goto("data:text/html,<title>individual test</title>");
    expect(browser.contexts()).toContain(owned);
  });
  test("the preceding context closes and the shared fixture survives", async ({ browser }) => {
    expect(owned).toBeDefined();
    expect(browser.contexts()).not.toContain(owned);
    expect(browser.contexts()).toContain(shared);
    expect(await shared.pages()[0].title()).toBe("shared fixture");
  });
});
