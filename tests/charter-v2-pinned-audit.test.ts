// Fully fake HTTP fixtures: exercise production reader arguments without any real node.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { readFileSync } from "node:fs";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { revAddressOf } from "../src/chain/keys";
import { buildCharterV2, charterReferenceV2 } from "../src/chain/charter-protocol-v2.js";
import { projectRhoGovLegacyCharter } from "../src/chain/success-charter-v2";
import { readRhoGovCharterAuditAt, type RhoGovCharterAuditSelection } from "../src/chain/charter-v2-pinned-audit";

const legacy = JSON.parse(readFileSync(new URL("../contract/success-charter-1-vector.json", import.meta.url), "utf8"));
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const key = new Uint8Array(32).fill(1);
const signer = revAddressOf(hex(key));
const voters = [signer, revAddressOf("02".repeat(32)), revAddressOf("03".repeat(32))];
const group = {
  members: Object.fromEntries(voters.map(addr => [addr, { role: addr === signer ? "admin" : "member", label: "" }])),
  admins: { [signer]: true },
  deleg: {}, topic: {}, ratings: {}, censures: {},
};

function fixture(numerator = 1, denominator = 4) {
  const rule = { id: "majority-with-quorum", version: 1, settings: { quorum: { numerator, denominator } } };
  const built = buildCharterV2(legacy.content, rule, projectRhoGovLegacyCharter);
  const anchor = legacy.content.proposer;
  const bytes = new TextEncoder().encode("qos:success-charter/1:handoff\n" + built.charterHash + "\n" + anchor);
  const sig = secp256k1.sign(sha256(bytes), key, { prehash: false, format: "compact" });
  const artifact = { ...built.content, charterHash: built.charterHash,
    signatures: ["sc1:" + anchor + ":" + hex(secp256k1.getPublicKey(key, true)) + ":" + hex(sig)] };
  const selection: RhoGovCharterAuditSelection = {
    nodeUrl: "https://fixture.invalid", networkId: "fixture", shardId: "/root",
    genesisHash: "a".repeat(64), blockHash: "b".repeat(64),
    issueUri: "rho:id:fixtureissue", groupUri: "rho:id:fixturegroup",
    groupId: legacy.content.group.id, charterHash: artifact.charterHash,
  };
  const ballots = { [signer]: ["approve"] };
  const rawIssue = {
    gid: selection.groupId, title: charterReferenceV2(artifact, voters, projectRhoGovLegacyCharter).title,
    mode: "approval", status: "closed", options: ["approve", "reject", "abstain"],
    voters: Object.fromEntries(voters.map(voter => [voter, true])), guests: {},
    ballots, results: {},
  };
  const native = { ballots, mode: "approval", winner: "approve", weights: { [signer]: 3 } };
  return { selected: selection, artifact, rawIssue, native };
}

type Fixture = ReturnType<typeof fixture>;
function mock(
  t: TestContext, f: Fixture, options: {
    malformedRoll?: boolean; wrongBlockFor?: string; nativeNoWeight?: boolean;
    changedGenesis?: boolean; mutateArchive?: boolean; topologyUnavailable?: boolean;
    outsideStanding?: "deleg" | "topic" | "ratings" | "censures" | "admin";
  } = {},
) {
  const calls: string[] = [];
  const s = f.selected;
  let idReads = 0;
  const json = (value: unknown) => new Response(JSON.stringify(value));
  const fake = t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(new URL(url).origin, s.nodeUrl);
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    const path = new URL(url).pathname;
    if (path === "/api/status") {
      calls.push("status");
      idReads++;
      assert.equal(init?.method, "GET");
      if (options.mutateArchive && idReads === 1) f.artifact.charterHash = "e".repeat(64);
      return json({ networkId: s.networkId, shardId: s.shardId,
        genesisHash: options.changedGenesis && idReads > 1 ? "e".repeat(64) : s.genesisHash });
    }
    if (path === "/api/v1/shards") {
      calls.push("topology");
      assert.equal(init?.method, "GET");
      if (options.topologyUnavailable) return new Response("unavailable", { status: 404 });
      return json({ primaryShard: s.shardId, shards: [{ primary: true, shardId: s.shardId, genesisHash: s.genesisHash }] });
    }
    assert.equal(path, "/api/explore-deploy-by-block-hash");
    assert.equal(init?.method, "POST");
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(Object.keys(body).sort(), ["blockHash", "term", "usePreStateHash"]);
    assert.equal(body.blockHash, s.blockHash);
    assert.equal(body.usePreStateHash, false);
    let which: string, output: unknown;
    if (body.term.includes('"issueOf"')) {
      which = "issue";
      assert.ok(body.term.includes(s.issueUri));
      assert.ok(body.term.includes("success-charter-" + s.charterHash));
      output = options.malformedRoll ? { ...f.rawIssue, voters: { [signer]: false } } : f.rawIssue;
    } else if (body.term.includes('"groupOf"')) {
      which = "group";
      assert.ok(body.term.includes(s.groupUri));
      assert.ok(body.term.includes(s.groupId));
      const unlisted = "fixture-unlisted-account";
      const scope = options.outsideStanding;
      output = scope === "topic" ?
        { ...group, topic: { ["success-charter-" + s.charterHash]: { [unlisted]: signer } } } :
        scope === "deleg" ? { ...group, deleg: { [signer]: unlisted } } :
        scope === "ratings" ? { ...group, ratings: { [unlisted]: { [signer]: 1 } } } :
        scope === "censures" ? { ...group, censures: { [signer]: { [unlisted]: true } } } :
        scope === "admin" ? { ...group, admins: { ...group.admins, [unlisted]: true },
          members: { ...group.members, [unlisted]: { role: "admin", label: "" } } } : group;
    } else {
      which = "native";
      assert.ok(body.term.includes("rho:gov:resolveWeights"));
      assert.ok(body.term.includes("rho:gov:tally"));
      assert.ok(body.term.includes(s.groupUri) && body.term.includes(s.issueUri));
      assert.ok(body.term.includes("success-charter-" + s.charterHash));
      output = options.nativeNoWeight ? { ...f.native, weights: undefined } : f.native;
    }
    calls.push(which);
    return json({ block: { blockHash: options.wrongBlockFor === which ? "c".repeat(64) : s.blockHash }, expr: [output] });
  });
  return { calls, restore: () => fake.mock.restore() };
}

test("the same raw ballots yield distinct pending diagnostics under two signed rules", async t => {
  for (const [denominator, finding] of [[4, "majority"], [2, "no-quorum"]] as const) {
    const f = fixture(1, denominator);
    const m = mock(t, f);
    try {
      const result = await readRhoGovCharterAuditAt(f.selected, f.artifact);
      assert.equal(result.status, "pending");
      assert.equal(result.ruleVerified, true);
      assert.equal(result.diagnostic?.finding, finding);
      assert.equal(result.observedBlockHash, f.selected.blockHash);
      assert.equal(result.openingEvidence, "unverified");
      assert.equal(result.finalityEvidence, "unverified");
      assert.deepEqual(m.calls, ["status", "topology", "issue", "group", "native", "status", "topology"]);
    } finally { m.restore(); }
  }
});

test("a naked reference never requests group data or a native outcome", async t => {
  const f = fixture();
  const m = mock(t, f);
  const result = await readRhoGovCharterAuditAt(f.selected);
  assert.equal(result.status, "pending");
  assert.equal(result.ruleVerified, false);
  assert.equal(result.diagnostic, null);
  assert.deepEqual(m.calls, ["status", "topology", "issue", "status", "topology"]);
});

test("the verified archive is captured before any asynchronous read", async t => {
  const f = fixture();
  mock(t, f, { mutateArchive: true });
  const result = await readRhoGovCharterAuditAt(f.selected, f.artifact);
  assert.equal(result.charterHash, f.selected.charterHash);
  assert.equal(result.ruleVerified, true);
});

test("missing native weights cannot produce a diagnostic and no fallback is made", async t => {
  const f = fixture();
  const m = mock(t, f, { nativeNoWeight: true });
  const result = await readRhoGovCharterAuditAt(f.selected, f.artifact);
  assert.equal(result.ruleVerified, true);
  assert.equal(result.diagnostic, null);
  assert.match("reason" in result ? result.reason ?? "" : "", /voter weights/);
  assert.equal(m.calls.filter(x => x === "native").length, 1);
});

test("a mismatched block or malformed raw roll fails closed before native outcome", async t => {
  const f = fixture();
  for (const options of [{ wrongBlockFor: "group" }, { malformedRoll: true }]) {
    const m = mock(t, f, options);
    try {
      await assert.rejects(readRhoGovCharterAuditAt(f.selected, f.artifact), /block mismatch|roll/);
      assert.equal(m.calls.includes("native"), false);
    } finally { m.restore(); }
  }
});

test("an incompatible topology route or a changed genesis prevents issuing a diagnostic", async t => {
  const f = fixture();
  const old = mock(t, f, { topologyUnavailable: true });
  try {
    await assert.rejects(readRhoGovCharterAuditAt(f.selected, f.artifact), /chain identity unavailable/);
    assert.deepEqual(old.calls, ["status", "topology"]);
  } finally { old.restore(); }

  const changed = mock(t, f, { changedGenesis: true });
  await assert.rejects(readRhoGovCharterAuditAt(f.selected, f.artifact), /genesis mismatch/);
  assert.deepEqual(changed.calls, ["status", "topology", "issue", "group", "native", "status"]);
});

test("out-of-roll native contributors decline diagnostics before standing is evaluated", async t => {
  const f = fixture();
  for (const outsideStanding of ["deleg", "topic", "ratings", "censures", "admin"] as const) {
    const m = mock(t, f, { outsideStanding });
    try {
      const result = await readRhoGovCharterAuditAt(f.selected, f.artifact);
      assert.equal(result.status, "pending");
      assert.equal(result.ruleVerified, true);
      assert.equal(result.diagnostic, null);
      assert.match("reason" in result ? result.reason ?? "" : "", /outside the committed electorate/);
      assert.equal(m.calls.includes("native"), false);
    } finally { m.restore(); }
  }
});
