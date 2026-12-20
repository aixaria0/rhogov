// Offline journal regressions: no real storage, locks, signers or network.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  withCharterV2Reservation, type CharterV2JournalEnvironment,
  type CharterV2JournalOperations, type CharterV2JournalScope, type SignedCharterV2Deploy,
} from "../src/chain/charter-v2-journal";

const scope: CharterV2JournalScope = {
  genesisHash: "a".repeat(64), shardId: "/dev", groupUri: "rho:id:group",
  issueUri: "rho:id:issue", groupId: "fixture", charterHash: "b".repeat(64),
};
const payload: SignedCharterV2Deploy = {
  data: { term: "fixture only", timestamp: 1, phloPrice: 1, phloLimit: 5, validAfterBlockNumber: 0, shardId: "/dev" },
  deployer: "04" + "c".repeat(128), signature: "30" + "d".repeat(14), sigAlgorithm: "secp256k1",
};

class FakeLocks implements Pick<LockManager, "request"> {
  private tail: Promise<unknown> = Promise.resolve();
  request<T>(
    name: string, options: LockOptions | LockGrantedCallback<T>, callback?: LockGrantedCallback<T>,
  ): Promise<T> {
    assert.notEqual(typeof options, "function");
    assert.equal((options as LockOptions).mode, "exclusive");
    assert.ok(callback);
    const run = this.tail.then(() => callback({ name, mode: "exclusive" }));
    this.tail = run.catch(() => undefined);
    return run;
  }
}

function fixture() {
  const entries = new Map<string, string>();
  const environment: CharterV2JournalEnvironment = {
    storage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => { entries.set(key, value); },
    },
    locks: new FakeLocks(),
  };
  const trace: string[] = [];
  const operations: CharterV2JournalOperations = {
    beforeReserve: () => { trace.push("consent"); return true; },
    prepareSigned: () => {
      assert.equal(JSON.parse([...entries.values()].at(-1)!).state, "reserved");
      trace.push("sign");
      return payload;
    },
    validateReceipt: (receipt) => {
      assert.equal(receipt.proposalId, "success-charter-" + scope.charterHash);
      assert.deepEqual(receipt.signed, payload);
      trace.push("validate");
      return true;
    },
    send: (receipt) => {
      assert.deepEqual(JSON.parse([...entries.values()].at(-1)!), receipt);
      trace.push("send");
      return true;
    },
  };
  return { entries, environment, trace, operations };
}
const run = (f: ReturnType<typeof fixture>) =>
  withCharterV2Reservation(scope, f.environment, f.operations);

test("an exact signed receipt is readable before the only acknowledgement", async () => {
  const f = fixture();
  const result = await run(f);
  assert.equal(result.reason, "acknowledged");
  assert.deepEqual(f.trace, ["consent", "sign", "validate", "send"]);
  assert.equal((await run(f)).reason, "existing-receipt");
  assert.equal(f.trace.filter(x => x === "send").length, 1);
});

test("a lost acknowledgement retains the exact receipt across subsequent attempts", async () => {
  const f = fixture();
  f.operations.send = (receipt) => {
    assert.deepEqual(JSON.parse([...f.entries.values()][0]), receipt);
    f.trace.push("send");
    throw new Error("mock transport acknowledgement lost");
  };
  assert.equal((await run(f)).reason, "unconfirmed-send");
  const saved = [...f.entries.values()][0];
  assert.equal((await run(f)).reason, "existing-receipt");
  assert.equal([...f.entries.values()][0], saved);
  assert.equal(f.trace.filter(x => x === "send").length, 1);
});

test("absence of locks, storage, or readable write prevents signing and sending", async () => {
  const f = fixture();
  await assert.rejects(withCharterV2Reservation(scope, { ...f.environment, locks: undefined }, f.operations), /Web Locks/);
  await assert.rejects(withCharterV2Reservation(scope, { ...f.environment, storage: undefined }, f.operations), /storage unavailable/);
  await assert.rejects(withCharterV2Reservation(
    scope, { ...f.environment, storage: { getItem: () => null, setItem: () => {} } }, f.operations,
  ), /read back/);
  assert.deepEqual(f.trace, ["consent"]);
});

test("a failed final receipt write prevents dispatch and retains the reservation", async () => {
  const f = fixture();
  const storage = f.environment.storage!;
  f.environment.storage = {
    getItem: storage.getItem,
    setItem: (key, value) => {
      if (JSON.parse(value).state === "signed") throw new Error("mock quota error");
      storage.setItem(key, value);
    },
  };
  await assert.rejects(run(f), /read back/);
  assert.equal((await run(f)).reason, "existing-reservation");
  assert.deepEqual(f.trace, ["consent", "sign", "validate"]);
});

test("denial and nonpositive plan validation cannot dispatch", async () => {
  const f = fixture();
  f.operations.beforeReserve = () => false;
  await assert.rejects(run(f), /confirmation/);
  assert.equal(f.entries.size, 0);
  f.operations.beforeReserve = () => true;
  f.operations.validateReceipt = () => false;
  await assert.rejects(run(f), /reviewed D-1 plan/);
  assert.deepEqual(f.trace, ["sign"]);
  assert.equal((await run(f)).reason, "existing-reservation");
});

test("competing policy requests for the identical proposal never both send", async () => {
  const f = fixture();
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  const firstSend = f.operations.send;
  f.operations.send = async receipt => {
    await paused;
    return firstSend(receipt);
  };
  const first = run(f);
  const second = run(f);
  release();
  assert.equal((await first).reason, "acknowledged");
  assert.equal((await second).reason, "existing-receipt");
  assert.equal(f.trace.filter(x => x === "sign").length, 1);
  assert.equal(f.trace.filter(x => x === "send").length, 1);
});

test("a corrupt prior record blocks both signing and sending", async () => {
  const f = fixture();
  assert.equal((await run(f)).reason, "acknowledged");
  const [key] = f.entries.keys();
  f.entries.set(key, "{");
  f.trace.length = 0;
  assert.equal((await run(f)).reason, "invalid-journal");
  assert.equal(f.entries.get(key), "{");
  assert.deepEqual(f.trace, []);
});

test("separate genesis identities do not collide in the journal", async () => {
  const f = fixture();
  assert.equal((await run(f)).reason, "acknowledged");
  assert.equal((await withCharterV2Reservation(
    { ...scope, genesisHash: "e".repeat(64) }, f.environment, f.operations,
  )).reason, "acknowledged");
  assert.equal(f.entries.size, 2);
});
