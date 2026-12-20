// Browser-origin durable submission barrier for an explicitly approved V2 charter.
// This module does not choose a rule, sign, fetch, reconcile or clear any record.
import type { DeployData } from "./keys.js";

const SCHEMA = "rhogov:charter-v2-journal/1";
const hash = /^[a-f0-9]{64}$/;
const uri = /^rho:id:[a-z0-9]+$/;
const shard = /^\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/;

export type CharterV2JournalScope = Readonly<{
  genesisHash: string;
  shardId: string;
  groupUri: string;
  issueUri: string;
  groupId: string;
  charterHash: string;
}>;

export type SignedCharterV2Deploy = Readonly<{
  data: Readonly<DeployData>;
  deployer: string;
  signature: string;
  sigAlgorithm: "secp256k1";
}>;

type EntryContext = Readonly<{
  schema: typeof SCHEMA;
  scope: CharterV2JournalScope;
  proposalId: string;
}>;
type Reservation = EntryContext & Readonly<{ state: "reserved" }>;
export type CharterV2SignedReceipt =
  EntryContext & Readonly<{ state: "signed"; signed: SignedCharterV2Deploy }>;

export interface CharterV2JournalEnvironment {
  storage?: Pick<Storage, "getItem" | "setItem">;
  locks?: Pick<LockManager, "request">;
}
export interface CharterV2JournalOperations {
  /** Check renewed approval/target if needed, after checking the existing barrier. */
  beforeReserve?: () => boolean | Promise<boolean>;
  /** Only prepares local bytes; it must not perform submission. */
  prepareSigned: () => SignedCharterV2Deploy | Promise<SignedCharterV2Deploy>;
  /** Verify D-1 signature, exact reviewed term and target. A truthy value is not approval. */
  validateReceipt: (receipt: CharterV2SignedReceipt) => boolean;
  /** Sole send hook. Return true only for the validated acknowledgement of this signature. */
  send: (receipt: CharterV2SignedReceipt) => boolean | Promise<boolean>;
}

export type CharterV2JournalResult =
  | { status: "unknown"; reason: "existing-reservation" | "invalid-journal" }
  | { status: "unknown"; reason: "unconfirmed-send"; receipt: CharterV2SignedReceipt }
  | { status: "pending"; reason: "existing-receipt" | "acknowledged"; receipt: CharterV2SignedReceipt };

function snapshotScope(input: CharterV2JournalScope): CharterV2JournalScope {
  const { genesisHash, shardId, groupUri, issueUri, groupId, charterHash } = input;
  if (typeof genesisHash !== "string" || !hash.test(genesisHash) ||
      typeof charterHash !== "string" || !hash.test(charterHash) ||
      typeof shardId !== "string" || !shard.test(shardId) ||
      typeof groupUri !== "string" || !uri.test(groupUri) ||
      typeof issueUri !== "string" || !uri.test(issueUri) ||
      typeof groupId !== "string" || !groupId.trim() || groupId !== groupId.trim()) {
    throw new Error("Invalid charter journal scope; no send");
  }
  return Object.freeze({ genesisHash, shardId, groupUri, issueUri, groupId, charterHash });
}

function entryContext(scope: CharterV2JournalScope): EntryContext {
  return { schema: SCHEMA, scope, proposalId: "success-charter-" + scope.charterHash };
}

function storageKey(scope: CharterV2JournalScope): string {
  // No endpoint, label or wallet: moving to another name for this chain or
  // choosing another account must not permit a second proposal submission.
  return SCHEMA + ":" + JSON.stringify([
    scope.genesisHash, scope.shardId, scope.groupUri, scope.issueUri, scope.groupId, scope.charterHash,
  ]);
}

function snapshotSigned(
  input: SignedCharterV2Deploy, scope: CharterV2JournalScope,
): SignedCharterV2Deploy {
  const { data, deployer, signature, sigAlgorithm } = input;
  const {
    term, timestamp, phloPrice, phloLimit, validAfterBlockNumber, shardId,
  } = data;
  if (sigAlgorithm !== "secp256k1" ||
      typeof deployer !== "string" || !/^04[a-f0-9]{128}$/.test(deployer) ||
      typeof signature !== "string" || !/^(?:[a-f0-9]{2}){8,72}$/.test(signature) ||
      typeof term !== "string" || !term.trim() || shardId !== scope.shardId ||
      !Number.isSafeInteger(timestamp) || timestamp < 1 ||
      !Number.isSafeInteger(phloPrice) || phloPrice < 1 ||
      !Number.isSafeInteger(phloLimit) || phloLimit < 1 ||
      !Number.isSafeInteger(validAfterBlockNumber) || validAfterBlockNumber < 0) {
    throw new Error("Invalid signed charter receipt; no send");
  }
  return Object.freeze({
    data: Object.freeze({ term, timestamp, phloPrice, phloLimit, validAfterBlockNumber, shardId }),
    deployer, signature, sigAlgorithm,
  });
}

function readExisting(raw: string, base: EntryContext): CharterV2JournalResult {
  try {
    const parsed = JSON.parse(raw) as Reservation | CharterV2SignedReceipt;
    if (parsed?.state === "reserved" &&
        raw === JSON.stringify({ ...base, state: "reserved" })) {
      return { status: "unknown", reason: "existing-reservation" };
    }
    if (parsed?.state === "signed") {
      const receipt: CharterV2SignedReceipt = Object.freeze({
        ...base, state: "signed", signed: snapshotSigned(parsed.signed, base.scope),
      });
      // Existing bytes are a local repeat barrier, not verified evidence.
      // Read-only reconciliation must independently revalidate the D-1
      // signature, expected plan/chain and matching pinned Issue observation.
      if (raw === JSON.stringify(receipt)) {
        return { status: "pending", reason: "existing-receipt", receipt };
      }
    }
  } catch { /* leave malformed storage intact; do not assume absence */ }
  return { status: "unknown", reason: "invalid-journal" };
}

function saveAndConfirm(
  storage: NonNullable<CharterV2JournalEnvironment["storage"]>,
  key: string, entry: Reservation | CharterV2SignedReceipt,
): void {
  const raw = JSON.stringify(entry);
  try {
    storage.setItem(key, raw);
    if (storage.getItem(key) !== raw) throw new Error("receipt read-back mismatch");
  } catch {
    throw new Error("Could not persist and read back the charter journal; no send");
  }
}

/**
 * The caller controls consent and the sole send hook; the journal owns the
 * same-origin cross-tab barrier. Reserved/signed entries are never removed
 * here, even for unacknowledged requests. Reconciliation is a separate read.
 */
export async function withCharterV2Reservation(
  input: CharterV2JournalScope,
  { storage, locks }: CharterV2JournalEnvironment,
  operations: CharterV2JournalOperations,
): Promise<CharterV2JournalResult> {
  const scope = snapshotScope(input);
  const base = entryContext(scope);
  const key = storageKey(scope);
  if (!locks || typeof locks.request !== "function") {
    throw new Error("Web Locks unavailable; charter not signed or sent");
  }
  if (!storage || typeof storage.getItem !== "function" || typeof storage.setItem !== "function") {
    throw new Error("Charter journal storage unavailable; nothing signed or sent");
  }

  return locks.request(key, { mode: "exclusive" }, async lock => {
    if (!lock || lock.mode !== "exclusive" || lock.name !== key) {
      throw new Error("Exclusive charter reservation unavailable; nothing signed or sent");
    }
    const prior = storage.getItem(key);
    if (prior !== null) return readExisting(prior, base);

    if (operations.beforeReserve && await operations.beforeReserve() !== true) {
      throw new Error("Charter confirmation or preflight not satisfied; nothing signed or sent");
    }
    // A successfully read-back reservation precedes even the signing hook.
    const enteredWhileReviewing = storage.getItem(key);
    if (enteredWhileReviewing !== null) return readExisting(enteredWhileReviewing, base);
    const reservation: Reservation = { ...base, state: "reserved" };
    saveAndConfirm(storage, key, reservation);
    const receipt: CharterV2SignedReceipt = Object.freeze({
      ...base, state: "signed", signed: snapshotSigned(await operations.prepareSigned(), scope),
    });
    if (operations.validateReceipt(receipt) !== true) {
      throw new Error("Signed receipt did not match the reviewed D-1 plan; no send");
    }
    if (storage.getItem(key) !== JSON.stringify(reservation)) {
      throw new Error("Charter journal reservation changed during signing; no send");
    }
    saveAndConfirm(storage, key, receipt);
    // No await between signed-receipt read-back and starting the one send.
    try {
      if (await operations.send(receipt) === true) {
        return { status: "pending", reason: "acknowledged", receipt };
      }
    } catch { /* transport failure after the attempt is not proof of no admission */ }
    return { status: "unknown", reason: "unconfirmed-send", receipt };
  });
}
