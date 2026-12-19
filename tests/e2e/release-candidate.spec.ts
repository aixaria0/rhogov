import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { test } from "./fixtures";
import { APP, NODE, onboard, person } from "./helpers";

interface Candidate {
  nodeSourceSha: string;
  nodeBinarySha256: string;
  networkId: string;
  shardId: string;
  genesisBlockHash: string;
  frontendSourceSha: string;
  frontendSha256: string;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const candidatePath = process.env.RHOGOV_RELEASE_CANDIDATE;

test("the pinned browser artifact recovers a community install through finality", async ({ browser, request }, testInfo) => {
  test.skip(!candidatePath, "Run this acceptance check with the explicit release candidate pins.");
  const candidate = JSON.parse(await readFile(candidatePath!, "utf8")) as Candidate;
  for (const [field, width] of [
    ["nodeSourceSha", 40], ["nodeBinarySha256", 64], ["genesisBlockHash", 64],
    ["frontendSourceSha", 40], ["frontendSha256", 64],
  ] as const) {
    expect(candidate[field], field).toMatch(new RegExp(`^[a-f0-9]{${width}}$`));
  }
  expect(candidate.networkId).toBeTruthy();
  expect(candidate.shardId).toMatch(/^\//);
  expect(new URL(NODE).hostname, "use a dedicated loopback node with disposable funded keys").toBe("127.0.0.1");
  expect(new URL(APP).hostname, "serve the built artifact from loopback").toBe("127.0.0.1");

  const binary = await readFile(process.env.RHOGOV_RNODE_BINARY!);
  expect(sha256(binary), "node artifact digest").toBe(candidate.nodeBinarySha256);
  const served = await request.get(APP);
  expect(served.ok()).toBe(true);
  expect(sha256(await served.body()), "served frontend digest").toBe(candidate.frontendSha256);
  const version = await request.get(new URL("version.json", APP).toString());
  expect((await version.json()).build, "frontend source version").toBe(candidate.frontendSourceSha.slice(0, 7));

  const status = await (await request.get(`${NODE}/api/v1/status`)).json();
  expect(status.networkId).toBe(candidate.networkId);
  expect(status.shardId).toBe(candidate.shardId);
  expect(status.version.node).toMatch(new RegExp(`\\(${candidate.nodeSourceSha}\\)$`));
  const blocks = await (await request.get(`${NODE}/api/blocks/0/0`)).json();
  expect(blocks.find((b: { blockNumber: number }) => b.blockNumber === 0)?.blockHash).toBe(candidate.genesisBlockHash);

  const alice = await person(browser, "Alice");
  await onboard(alice, "Alice");
  const name = `Pinned recovery ${Date.now()}`;
  await alice.getByRole("button", { name: "Start a new community" }).click();
  await alice.getByPlaceholder("e.g. RChain Cooperative").fill(name);
  const settlementRoute = "**/api/v1/deploy-settlement/*";
  await alice.route(settlementRoute, route => route.fulfill({ status: 503, body: "connection unavailable" }));

  let installTerm: string | undefined;
  let installPosts = 0;
  let received: (reply: { signature: string; status: number }) => void;
  const accepted = new Promise<{ signature: string; status: number }>(resolve => { received = resolve; });
  await alice.route("**/api/deploy", async route => {
    const envelope = route.request().postDataJSON();
    if (installTerm === undefined) installTerm = envelope.data.term;
    if (envelope.data.term !== installTerm) {
      await route.continue();
      return;
    }
    installPosts++;
    const response = await route.fetch();
    await route.abort(); // The node received the write, but the browser gets no response.
    if (installPosts === 1) received({ signature: envelope.signature, status: response.status() });
  });
  await alice.getByRole("button", { name: "Start community" }).click();
  const post = await accepted;
  expect(post.status, "HTTP admission on the chosen node").toBe(200);
  expect(post.signature).toMatch(/^[a-f0-9]+$/);
  const stored = await alice.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => key.startsWith("rhogov:pending-install:"))
    .map(([, value]) => JSON.parse(value)));
  expect(stored).toContainEqual({ sig: post.signature, name, genesis: candidate.genesisBlockHash });

  await alice.goto(APP + "#/welcome");
  await alice.reload();
  await alice.getByRole("button", { name: "Start a new community" }).click();
  await expect(alice.getByText(`You started ${name} earlier`)).toBeVisible();
  await expect(alice.getByText("Three contracts installed")).toHaveCount(0);
  await alice.unroute(settlementRoute);
  await alice.getByRole("button", { name: `Look for “${name}”` }).click();
  await expect(alice.getByText("Three contracts installed")).toBeVisible({ timeout: 120_000 });
  expect(installPosts).toBe(1);

  const final = await (await request.get(`${NODE}/api/v1/deploy-settlement/${post.signature}`)).json();
  expect(final).toMatchObject({ deployId: post.signature, stage: "finalizedSuccess", settlementConfirmed: true });
  const executed = await (await request.get(`${NODE}/api/v1/deploy-status/${post.signature}`)).json();
  const reply = executed.ProcessedWithSuccess ?? executed.processedWithSuccess;
  expect(reply.block.blockHash).toBe(final.blockHash);
  const installation = await alice.evaluate(label => JSON.parse(localStorage.getItem("rhogov:communities") ?? "[]")
    .find((community: { name: string }) => community.name === label), name);
  expect(installation.chain).toBe(candidate.genesisBlockHash);
  for (const contract of ["inbox", "group", "issue"]) {
    expect(installation[contract]).toMatch(/^rho:id:/);
    expect(JSON.stringify(reply.deployResult)).toContain(installation[contract]);
  }
  const evidencePath = testInfo.outputPath("release-candidate-evidence.json");
  await writeFile(evidencePath, JSON.stringify({
    ...candidate, deployId: post.signature, blockHash: final.blockHash,
    stage: final.stage, installPosts, contracts: {
      inbox: installation.inbox, group: installation.group, issue: installation.issue,
    },
  }, null, 2) + "\n");
  await testInfo.attach("release-candidate-evidence", { contentType: "application/json", path: evidencePath });
});
