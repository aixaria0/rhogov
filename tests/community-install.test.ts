import { strict as assert } from "node:assert";
import { test } from "node:test";
import { installCommunity, type InstallJournal } from "../src/chain/community-install";
import { Gov } from "../src/chain/gov";
import { DeployFailed, RNode, type RhoValue } from "../src/chain/node";

const a: RhoValue[] = [["installed", "Inbox", "rho:id:inbox"], ["installed", "Group", "rho:id:group"]];
const b: RhoValue[] = [["installed", "Issue", "rho:id:issue"]];
const result = { inbox: "rho:id:inbox", group: "rho:id:group", issue: "rho:id:issue" };

function fixture() {
  let journal: InstallJournal | undefined;
  let lost: string | undefined;
  let fails = false;
  let unavailable = false;
  const events: string[] = [];
  const node: Pick<RNode, "deploy" | "outcome"> = {
    async deploy(term, _key, opts) {
      const sig = term === "first" ? "a1" : "b2";
      opts?.onTick?.signed?.(sig);
      events.push("POST:" + sig);
      if (sig === lost) throw new Error("connection lost after POST");
      if (sig === "b2" && fails) throw new DeployFailed("rolled back");
      return sig === "a1" ? a : b;
    },
    async outcome(sig) {
      events.push("lookup:" + sig);
      return sig === "a1" ? a : sig === "b2" ? b : [...a, ...b];
    },
  };
  const run = (resume?: string, terms: [string, string] = ["first", "second"]) =>
    installCommunity(node, "fixture", undefined, { resume, terms, journal, gate: async () => {}, save: value => {
      if (unavailable) throw new Error("storage unavailable");
      journal = structuredClone(value);
      events.push("saved:" + (value.second ?? (value.initial ? "refs" : value.first)));
    } });
  return { events, run, lose(sig?: string) { lost = sig; }, fail(value: boolean) { fails = value; }, blockWrites() { unavailable = true; }, journal: () => journal };
}

test("community becomes ready only after both ordered stages; each signature is saved before POST", async () => {
  const f = fixture();
  assert.deepEqual(await f.run(), result);
  assert.deepEqual(f.events, ["saved:a1", "POST:a1", "saved:refs", "saved:b2", "POST:b2"]);
});
test("a lost first acknowledgement is recovered by lookup without resubmitting stage 1", async () => {
  const f = fixture(); f.lose("a1");
  await assert.rejects(f.run(), /connection lost/); f.lose();
  assert.deepEqual(await f.run(), result);
  assert.deepEqual(f.events, ["saved:a1", "POST:a1", "lookup:a1", "saved:refs", "saved:b2", "POST:b2"]);
});
test("a lost second acknowledgement checks the saved signature without resubmitting either stage", async () => {
  const f = fixture(); f.lose("b2");
  await assert.rejects(f.run(), /connection lost/); f.lose();
  assert.deepEqual(await f.run(), result);
  assert.deepEqual(f.events, ["saved:a1", "POST:a1", "saved:refs", "saved:b2", "POST:b2", "lookup:b2"]);
});
test("a stage-2 execution failure preserves the confirmed first stage for a new explicit attempt", async () => {
  const f = fixture(); f.fail(true);
  await assert.rejects(f.run(), /rolled back/);
  assert.equal(f.journal()?.second, undefined);
  assert.equal(f.journal()?.initial?.group, result.group);
  f.fail(false);
  assert.deepEqual(await f.run(), result);
  assert.equal(f.events.filter(x => x === "POST:a1").length, 1);
});
test("legacy install signatures only use lookup; unavailable persistence prevents POST", async () => {
  const f = fixture();
  assert.deepEqual(await f.run("c3"), result);
  assert.deepEqual(f.events, ["lookup:c3"]);
  f.blockWrites();
  await assert.rejects(f.run(), /storage unavailable/);
  assert.deepEqual(f.events, ["lookup:c3"]);
});
test("oversized second stage fails before the first submission", async () => {
  const f = fixture();
  await assert.rejects(f.run(undefined, ["first", "é".repeat(32769)]), /64 KiB/);
  assert.deepEqual(f.events, []);
});

// Run the actual Gov.install entry point without sending a network request.
test("the real Council installer generates two D-1-sized terms", async (t) => {
  const sizes: number[] = [];
  t.mock.method(RNode.prototype, "deploy", async (term: string) => {
    sizes.push(Buffer.byteLength(term, "utf8"));
    return sizes.length === 1 ? a : b;
  });
  assert.deepEqual(await Gov.install("http://127.0.0.1:1", "fixture"), result);
  assert.equal(sizes.length, 2);
  assert.ok(sizes.every(size => size > 0 && size <= 65536));
  assert.ok(sizes[0] + sizes[1] > 65536);
  t.diagnostic(`actual deploy term bytes: ${sizes.join(", ")}`);
});
