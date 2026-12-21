# Decision records on the Playground

Phase 1 of [quantum-os#420](https://github.com/rhovision-org/quantum-os/issues/420) (gate A3)
needs a room's final decision to be written to the Playground chain and read back by anyone.
This page is the contract between RhoGov and any client that does that, the quantum-os
"Decide together" flow first.

## Where the records go

One shared **Channel/2** contract (rgov-core §4) per Playground chain. Its registry URI is
published in a pin file:

- `https://rhovision-org.github.io/rhogov/playground-decisions.json` (Pages)
- `https://raw.githubusercontent.com/rhovision-org/rhogov/main/public/playground-decisions.json`
  (same file, updated a few minutes sooner)

```json
{
  "schema": "rhogov.decision-registry/v1",
  "network": "playground",
  "endpoint": "https://playground.rhobot.net",
  "networkId": "playground",
  "shardId": "/playground",
  "genesisBlockHash": "<64 hex>",
  "channels": "rho:id:…",
  "installedBy": "1111…",
  "installDeploy": "<deploy id>",
  "installedAt": "<ISO time>"
}
```

**Check before use.** The Playground is a dev chain and gets reset. A reset changes its
genesis and drops the contract. A client must compare `genesisBlockHash` with the live node's
genesis (the primary shard row of `/api/v1/shards`, or block 0) and refuse to write when they
differ. The `playground-decisions` workflow checks every 6 hours; after a reset it installs
one new contract, publishes and reads back one smoke record, and commits a new pin. To repair
it sooner, run the workflow by hand (Actions → playground-decisions → Run workflow).

## Writing a record

One signed deploy, built by `rgov-core`'s `channelPublishDecisionProgram(channels, name, text)`:

- `name` is `qos-decision-<64 lowercase hex>`. quantum-os derives the hex from the room
  scope and round id. Any client may use its own 64-hex key, but it must be unique per
  decision: an existing channel refuses the second attempt, so a key is write-once.
- `text` is the record itself (canonical JSON), at most 12,000 encoded bytes. Put larger
  material off chain and publish its hash.
- The deploy opens a public channel under the signer's REV address, posts `text` once and
  closes the channel. On success the deploy result is
  `("decision-recorded", "<rev address>/qos-decision-<hex>", 1)`.
- Sign with D-1 (genesis-bound) like any other Rholo deploy. Test REV comes from the
  Playground faucet. Measured cost on a disposable node: about 143k phlo for a 4.5 kB record.

## Reading a record

Free, unsigned, by anyone (`/api/explore-deploy`):

- `channelInfoProgram(channels, id)` → `("info", {id, owner, name, policy: "open", closed: true, seq: 1, kept: 1})`,
  or `("gov-error", "no such channel", id)` when nothing was published.
- `channelPostsProgram(channels, id, 0, 2)` → `("posts", id, [{seq: 1, by, text}], 1, true, 1)`.
  Decode `text` with `channelText.decode`.

For audit-grade read-back pin the reads to the inclusion block
(`/api/explore-deploy-by-block-hash`), as quantum-os's `inspectTrialPublication` does.

## In code

`src/chain/decisions.ts` wraps all of this for TypeScript: `fetchDecisionPin`,
`checkDecisionPin`, `publishDecision`, `readDecision`, `installDecisionRegistry`.
From a shell:

```sh
npx tsx scripts/playground-decisions.ts check
RHOGOV_KEY=<hex> npx tsx scripts/playground-decisions.ts publish <64-hex key> record.json
npx tsx scripts/playground-decisions.ts read <rev address>/qos-decision-<64 hex>
```

## Not yet

- RhoGov's own UI does not list decision records yet; read them with the script or quantum-os.
- Testnet and mainnet records are Phase 2 (rholo#729, rhogov#146).
