// Offline issue routing tests. No node, UI wallet, storage, or network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Gov, toGroup, toIssue } from "../src/chain/gov";
import { aboutIssueId, argsIssueId } from "../src/chain/council";
import { loadCouncilIssue, loadIssueScreen, needsCharterIssueView } from "../src/ui/issue-route";

const gid = "fixture";
const iid = "success-charter-" + "b".repeat(64);
const row = (id: string, title: string, by = "opener") => toIssue(id, {
  gid, title, by, status: "closed", mode: "approval", options: ["approve", "reject", "abstain"],
  voters: { "fixture-member": true }, guests: {}, ballots: {}, results: { opener: "approve" },
});
const fixture = (title: string, primaryId = iid) => {
  const calls: string[] = [];
  const G: Pick<Gov, "issue" | "group" | "outcome"> = {
    async issue(id) {
      calls.push("issue:" + id);
      if (id === primaryId) return row(id, title);
      return row(id, "description", "someone else");
    },
    async group(id) {
      calls.push("group:" + id);
      return toGroup(id, { name: "Fixture", members: {}, admins: {} });
    },
    async outcome(groupId, id) {
      calls.push(`outcome:${groupId}:${id}`);
      return { levels: {}, discredited: [], trustActive: false, weights: {}, winner: "approve", ballots: {}, mode: "approval" };
    },
  };
  return { G, calls };
};

test("a v2 record is isolated before any ordinary group, tally, or description read", async () => {
  const f = fixture("qos/charter-ref/2:compact-reference");
  const result = await loadIssueScreen(f.G, gid, iid);
  assert.equal(result.kind, "charter");
  assert.ok(result.kind === "charter");
  assert.equal(result.version, "v2");
  assert.deepEqual(f.calls, ["issue:" + iid]);
});

test("unknown or malformed reserved charter versions never fall through", async () => {
  for (const title of ["qos/charter-ref/9:unsupported", "qos/charter-ref/2", "qos/charter-ref/", "unexpected title on reserved proposal id"]) {
    const f = fixture(title);
    const result = await loadIssueScreen(f.G, gid, iid);
    assert.ok(result.kind === "charter");
    assert.equal(result.version, "unsupported");
    assert.deepEqual(f.calls, ["issue:" + iid]);
  }
});

test("exact legacy /1 and ordinary issues retain the ordinary tally/read path", async () => {
  for (const title of ["qos/charter-ref/1:legacy", "qos/success-charter/1:legacy", "Regular vote"]) {
    assert.equal(needsCharterIssueView(title), false);
    const id = title === "Regular vote" ? "ordinary" : iid;
    const f = fixture(title, id);
    const result = await loadIssueScreen(f.G, gid, id);
    assert.ok(result.kind === "ordinary");
    assert.equal(result.out.winner, "approve");
    assert.equal(result.about, "");
    assert.deepEqual(f.calls, ["issue:" + id, "group:" + gid, `outcome:${gid}:${id}`, "issue:" + aboutIssueId(id)]);
  }
});

test("an unavailable issue does not load ordinary vote capabilities", async () => {
  const f = fixture("qos/charter-ref/2:compact-reference");
  f.G.issue = async () => null;
  assert.deepEqual(await loadIssueScreen(f.G, gid, iid), { kind: "missing" });
  assert.deepEqual(f.calls, []);
});

test("Council blocks all ordinary decision inputs for V2 and malformed reserved issues", async () => {
  for (const title of ["qos/charter-ref/2:reference", "qos/success-charter/7:unknown", "unexpected"]) {
    const f = fixture(title);
    const result = await loadCouncilIssue(f.G, iid);
    assert.equal(result.kind, "charter");
    assert.deepEqual(f.calls, ["issue:" + iid]);
  }
});

test("ordinary and V1 Council decisions retain the arguments issue read", async () => {
  for (const title of ["Ordinary", "qos/charter-ref/1:legacy"]) {
    const f = fixture(title, "decision");
    const result = await loadCouncilIssue(f.G, "decision");
    assert.equal(result.kind, "ordinary");
    assert.deepEqual(f.calls, ["issue:decision", "issue:" + argsIssueId("decision")]);
  }
});
