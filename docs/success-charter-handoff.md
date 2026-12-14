# QuantumOS → RhoGov success-charter/1 handoff (#291)

## Protocol and acceptance boundary

QuantumOS off-chain ratifies a proposed group charter; RhoGov records the **exact signed artifact** through its **existing Issue/4 contract on Rholo**. No change to node consensus or a new governance identity system is required.

**This implementation offers a concrete interoperable proposal record, not an automatic certification that a multi-stakeholder vote was ratified.** RhoGov Issue/4 records votes, a frozen roll, and an opener's claimed result; it does **not** itself prove that a charter was approved under every council's voting rules. That requires the independent native tally and policy verification before `approved`/`rejected` promotion.

## Immutable mapping

- The canonical payload is QuantumOS `success-charter/1`, built by the existing `success-charter.ts` implementation, with `charterHash = SHA-256(canonical JSON of content)`; `charterHash` and top-level `signatures` are excluded from that digest.
- The stable Issue/4 id is `success-charter-<64-lowercase-hex-hash>`.
The immutable Issue/4 title uses `qos/charter-ref/1:` plus URI-encoded canonical JSON.
It binds the charter content hash, sorted signer public keys, a SHA-256 URN for
the exact signed file, a digest of the sorted Group/4 voter addresses and the
rule. The opening sends every address as an Issue/4 voter. Reject guest rolls,
any logged roll edit (including before the first ballot), and digest drift.
Group/4 and Issue/4 are separate contracts. An opening-block membership
comparison is still needed to rule out a concurrent change.

The browser keeps the signed file under its URN in local storage before
submission. A different browser needs a copy from the group. The reference
alone proves neither availability nor authorization. A matching local copy
is reported as `hash-verified`. Missing bytes are reported as `unavailable`.
Older full-title proposals require separate inspection and block a new
submission under the same id.

One explicit choice per voter counts toward turnout. Strictly more than half
the frozen roll must cast approve, reject or abstain. Below that threshold the
audit reports `no-quorum`. The current interpretation includes abstention weight
in cast weight. Approval requires strictly more than half that weight and a
matching native winner. A diagnostic never changes the chain-facing status.
A common deadline and a pinned settlement and native tally are outstanding.

- `Issue.gid` is the exact QuantumOS group id; `mode` = `approval`, `options` = `["approve","reject","abstain"]`. Only one `open` call is made after checking that the id is absent.
- `Issue/4 open` is idempotent **by id only**, not by title: an `already` answer is insufficient. Every retry first reads the immutable record and checks title bytes, hash, group and options. A mismatch is a blocking conflict.
- A submitted deploy whose fate is unknown **must not** be resent automatically. Query the same id until it is visible or resolve the uncertainty explicitly.

## Handoff authorization and identity

- QuantumOS requires a closed group approval Poll, a strict approving majority, a recorded dyncap anchor, membership and on-chain Group/4 admin status, plus a **human confirmation** previewing the exact artifact and target before signing.
- The signer uses the existing funded **REV deploy wallet**; a compact secp256k1 signature covers domain-separated `SHA-256("qos:success-charter/1:handoff\\n" + charterHash + "\\n" + anchor)`. A signature field is `sc1:<anchor>:<compressed-public-key-hex>:<compact-signature-hex>`.
- Readers verify the signature and ensure that the signer wallet's derived REV address is a recorded RhoGov member and admin. The dyncap anchor↔wallet mapping in the room is still **self-asserted/TOFU**; a valid wallet signature is not a formal cryptographic proof of the hidden dyncap seed.
- The room bearer secret `cap:room:…`, goals, private notes and unshared personal artifacts must not be placed on chain. The title is **public data** after inclusion.
- RhoGov exposes `Gov.handoffSuccessCharter` (requires a review callback) and `Gov.successCharterStatus` through `src/chain/gov.ts`. Plain read and canonical checks are in `src/chain/success-charter.ts`.

## Read-only status semantics

| Observation | API status | Meaning |
|---|---|---|
| No Issue/4 record | `unknown` | No on-chain record independently found; not permission to auto-resubmit |
| Record open or locked, title/hash valid | `pending` | Exact signed artifact has a proposal record |
| Record closed, opener claims success | `pending` | Native tally and council policy have not been independently verified |
| Validated independent native tally + policy approval | `approved` **future gate** | Not inferred by this implementation |
| Validated independent native tally + policy rejection | `rejected` **future gate** | Not inferred by this implementation |

The API and the Group metadata preserve the proposal ID, content hash, Issue registry URI and observed read-block hash. A latest-block read may be reorgable; inclusion is **not** proof of finality or of the charter's multi-stakeholder ratification.

## Cross-repository evidence

Both repositories include the **byte-identical** `contract/success-charter-1-vector.json` (fixture SHA-256 `c4412739985985792725b1a6a783777365741c306ca0e98c3114399e92f97985`). QuantumOS tests the signer/validator, canonical Issue mapping, duplicate and forged-signature rejection. RhoGov tests the same hash/id/title and validation of an independently derived REV address. Integration must additionally exercise a **real disposable Rholo node** with Group/4 and Issue/4 installed, followed by an accepted signed opening deploy and read-back of the exact record; public four-validator Rholo #584 is out of scope.

## Non-promotion conditions

A green TypeScript build, a signed deploy accepted by the node, or an `Issue/4` record with status `closed` **does not close #291**. Completion requires demonstrated source-to-installed-binary provenance, exact read-back after inclusion, independent ballot/quorum/tally verification, verified chain finality where required, and a genuine human/group authorized handoff from a browser. Do not mark cross-repo chain governance as complete based solely on a mock or fixture.


### Mandatory trust classification (QOS/1 review)

- `walletSignature = secp256k1-wallet-verified`: the `sc1` authorization proves control of the matching REV wallet key for the domain-separated charter hash and claimed anchor.
- `dyncapAttribution = hash-only-tofu-unverified`: the room anchor is hash/TOFU attribution, **not** a dyncap seed signature or proof of seed possession.
- `pollRatification = not-independently-verified`: a room poll and Issue/4 record are not independent council ratification.

Reserve "signed" for the verified secp256k1 wallet authorization and on-chain deploy. Never label the room journal or dyncap anchor cryptographically signed.

## Independent ballot evidence audit (read-only)

The ballot audit reads the committed Issue/4 electorate. At quorum it compares
the published ballots with the native standing query and checks the weighted
majority. These reads can observe a moving tip. Keep the proposal pending
until independent opening and settlement evidence is available.

## Policy simulation (non-authoritative)

The simulateCharterPolicy helper is a deterministic what-if check of turnout, abstention, quorum and strict approval fraction. It is not an authenticated council policy, historical membership proof, weighted delegation tally, or Rholo finality witness. Even a hypothetical approve verdict never promotes chain status to approved.

## Ratification evidence envelope v1

The read-only auditCharterEvidence gate requires policy version, policy digest and source, a verified historical electorate snapshot, a reproduced native weighted tally with ballot/weight/delegation digests, and a finality proof bound to the same block as the tally. The envelope carries verification flags supplied by an independent verifier; this helper checks shape, binding and declared verification state, **not** signatures, cryptographic membership inclusion, native tally arithmetic, or finality itself. Untrusted callers can forge the flags; the gate is not an authority to promote to approved or rejected. Actual proof verification and adopted council policy remain external prerequisites.

### Transport preflight and privacy parity

Both handoff adapters validate the canonical content hash and reject reserved
private-state field names (including underscore/hyphen variants) before
network access. The shared negative fixture exercises rehashed, wallet-authorized
synthetic private fields: a valid hash or wallet signature does not override
this restriction. Field-name checks are not semantic detection of sensitive
information embedded in ordinary free text. QuantumOS status-by-hash inspects
the same observed record instead of selecting a second moving tip. No change
to council policy, finality, or status promotion is made.
