// Run against a fresh loopback Rholo node with the public localnet fixtures.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Gov } from "../src/chain/gov";
import { revAddressOf } from "../src/chain/keys";
import { sealedDigest } from "../src/chain/sealed-council";

const node = "http://127.0.0.1:40403";
const keys = await readFile(process.env.RHOGOV_FIXTURE_KEYS ?? "quantum-os/scripts/localnet/pk.txt", "utf8");
const fixture = (name: string) => {
  const key = keys.match(new RegExp(`^${name}=([0-9a-f]{64})$`, "m"))?.[1];
  assert.ok(key, `Missing localnet fixture for ${name}`);
  return key;
};
const aliceKey = fixture("alice"), bobKey = fixture("bob"), carolKey = fixture("carol");
const a = revAddressOf(aliceKey), b = revAddressOf(bobKey), c = revAddressOf(carolKey);
const refs = await Gov.install(node, aliceKey);
const community = { name: "Sealed Council fixtures", node, ...refs };
const alice = new Gov(community, () => aliceKey);
const bob = new Gov(community, () => bobKey);
const carol = new Gov(community, () => carolKey);
assert.ok(await alice.supportsSealedRounds());

const weights = "council-fixture.weights", args = "fixture.args";
const r = "aa".repeat(16), n = "ab".repeat(16);
const estimate = JSON.stringify(["council-fixture.users=70", "council-fixture.builders=30"]);
const revealText = 'con|Option A|Preserve a "public point" and 10%';
await alice.openIssue(weights, "council-fixture", "Weights", "estimate", ["council-fixture.users", "council-fixture.builders"], [a, b, c]);
await alice.openIssue(args, "council-fixture", "Arguments", "args", [], [a, b, c]);
await alice.sealedRound(weights, "start", [r, 12, 12]);
await alice.sealedRound(args, "start", [r, 12, 12]);
await bob.sealedRound(weights, "commit", [sealedDigest(weights, r, b, n, estimate)]);
await bob.sealedRound(args, "commit", [sealedDigest(args, r, b, n, revealText)]);
await carol.sealedRound(args, "commit", [sealedDigest(args, r, c, n, "An unpublished point")]);
await carol.sealedRound(args, "withdraw", []);
await assert.rejects(alice.addOption(args, "Early plaintext"), /voting on this issue is closed/i);
assert.deepEqual((await alice.issue(weights))?.ballots, {});
assert.deepEqual((await alice.issue(args))?.options, []);

async function untilHeight(height: number) {
  for (let done = 0; done < 100; done++) {
    if (((await alice.node.status()).latestBlockNumber ?? 0) >= height) return;
    await delay(500);
  }
  assert.fail("Localnet stopped progressing");
}
const wr = (await alice.issue(weights))!.sealed!, ar = (await alice.issue(args))!.sealed!;
await untilHeight(ar.commitUntil);
await assert.rejects(bob.sealedRound(weights, "reveal", [n, "[]"]), /does not match/);
await bob.sealedRound(weights, "reveal", [n, estimate]);
await bob.sealedRound(args, "reveal", [n, revealText]);
await assert.rejects(carol.sealedRound(args, "reveal", [n, "An unpublished point"]), /withdrawn|ineligible/);
await untilHeight(ar.revealUntil);
await carol.sealedRound(weights, "finish", []);
await carol.sealedRound(args, "finish", []);
assert.equal((await alice.issue(weights))?.sealed?.commitUntil, wr.commitUntil);
assert.deepEqual((await alice.issue(weights))?.ballots[b], JSON.parse(estimate));
assert.deepEqual((await alice.issue(args))?.options, [revealText]);
console.log("PASS: native Council phases verify commitments, withdrawal and late closure");
