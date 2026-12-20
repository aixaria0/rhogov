// Offline checks for Playground decision records (src/chain/decisions.ts).
// The live install/publish/read path runs in the playground-decisions workflow.
import test from "node:test";
import assert from "node:assert/strict";
import {
  DECISION_PIN_SCHEMA, PLAYGROUND, checkDecisionPin, decisionChannelName, decisionId,
  parseDecisionPin, readDecision, type DecisionPin,
} from "../src/chain/decisions";
import * as core from "../src/chain/rgov-core.js";
import type { RNode } from "../src/chain/node";

const G = "04627886594c5fd5a213ef7d0caa6ec85801b32ef24b7be2e9162080d6c82cbe";
const pin: DecisionPin = {
  schema: DECISION_PIN_SCHEMA, network: "playground", endpoint: PLAYGROUND, networkId: "playground",
  shardId: "/playground", genesisBlockHash: G, channels: "rho:id:abc123xyz",
  installedBy: "1111AtahZeefej4tvVR6ti9TJtv8yxLebvyDfxNeKaq6U9MhHk7NB", installDeploy: "3045".padEnd(140, "a"),
  installedAt: "2026-12-20T20:00:00.000Z",
};
const KEY = "ab".repeat(32);

/** A node that answers explore() from a queue and reports fixed status/genesis. */
function fakeNode(answers: unknown[], status = { networkId: "playground", shardId: "/playground", latestBlockNumber: 12 }, genesis = G) {
  const terms: string[] = [];
  return {
    terms,
    node: {
      status: async () => status,
      genesis: async () => genesis,
      explore: async (t: string) => { terms.push(t); return [answers.shift()]; },
    } as unknown as RNode,
  };
}

test("pin: accepts the published shape and refuses anything else", () => {
  assert.deepEqual(parseDecisionPin(JSON.parse(JSON.stringify(pin))), pin);
  for (const bad of [
    { ...pin, endpoint: "https://evil.example" }, { ...pin, channels: "rho:id:" },
    { ...pin, genesisBlockHash: G.toUpperCase() }, { ...pin, schema: "x" }, { ...pin, installedBy: "0x12" },
    null, [], "pin",
  ]) assert.throws(() => parseDecisionPin(bad));
  assert.doesNotThrow(() => parseDecisionPin({ ...pin, endpoint: "http://127.0.0.1:40403" }, "http://127.0.0.1:40403"));
});

test("naming: a decision is <publisher>/qos-decision-<64 hex>", () => {
  assert.equal(decisionChannelName(KEY), `qos-decision-${KEY}`);
  assert.equal(decisionId("1111x", KEY), `1111x/qos-decision-${KEY}`);
  assert.throws(() => decisionChannelName("ABC"));
  const term = core.channelPublishDecisionProgram(pin.channels, decisionChannelName(KEY), '{"q":"ok"}');
  assert.match(term, /rho:id:abc123xyz/);
  assert.match(term, /"decision-recorded"/);
});

test("check: live contract on the pinned genesis is ok", async () => {
  const { node, terms } = fakeNode([["gov-error", "no such channel", "x"]]);
  assert.deepEqual(await checkDecisionPin(pin, node), { ok: true, height: 12 });
  assert.match(terms[0], /rho:id:abc123xyz/);
});

test("check: a reset or a missing contract is reported, not trusted", async () => {
  assert.equal((await checkDecisionPin(pin, fakeNode([], undefined, "11".repeat(32)).node) as { reason: string }).reason, "reset");
  assert.equal((await checkDecisionPin(pin, fakeNode([["gov-error", "no facet", "self"]]).node) as { reason: string }).reason, "no-contract");
  assert.equal((await checkDecisionPin(pin, fakeNode([], { networkId: "testnet", shardId: "/testnet", latestBlockNumber: 1 }).node) as { reason: string }).reason, "wrong-network");
});

test("read: one closed post comes back decoded; absence is null", async () => {
  const id = decisionId(pin.installedBy, KEY);
  const text = 'decision "with quotes" ✓';
  const { node } = fakeNode([
    ["info", { id, owner: pin.installedBy, name: decisionChannelName(KEY), policy: "open", closed: true, seq: 1, kept: 1 }],
    ["posts", id, [{ seq: 1, by: pin.installedBy, text: core.channelText.encode(text) }], 1, true, 1],
  ]);
  assert.deepEqual(await readDecision(pin, id, node), { id, owner: pin.installedBy, closed: true, by: pin.installedBy, text });
  assert.equal(await readDecision(pin, id, fakeNode([["gov-error", "no such channel", id]]).node), null);
  await assert.rejects(readDecision(pin, id, fakeNode([
    ["info", { id, owner: pin.installedBy }], ["posts", id, [], null, false, 0],
  ]).node));
});
