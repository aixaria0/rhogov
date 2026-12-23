# rhogov

**[User guide →](docs/user-guide.md)** · **[Open the app →](https://rhovision-org.github.io/rhogov/)** · **[Decision records →](docs/decision-records.md)**

**Decide things together on Rholo.** An intuitive governance app for the
[rholo](https://github.com/rhovision-org/rholo) node: groups, liquid
democracy, a web of trust with accountability, multi-stakeholder councils, and inboxes,
all on chain.

rhogov is the successor UI to [rgov](https://github.com/rhovision-org/rgov). It doesn't
run rgov's 2021 contracts. It uses the governance that rholo and
[quantum-os](https://github.com/rhovision-org/quantum-os) now provide:

| piece | where it comes from | what it does |
|---|---|---|
| **Inbox, Group, Issue contracts** | quantum-os [`rgov-core.js`](https://github.com/rhovision-org/quantum-os/blob/main/RGov_Core.md) (vendored at [`src/chain/rgov-core.js`](src/chain/rgov-core.js)) | hold the facts: members, roles, delegations, trust ratings, censures, ballots, messages |
| **`rho:gov:trustLevels`, `:censure`, `:resolveWeights`, `:tally`** | rholo native system processes ([`qucalc`](https://github.com/rhovision-org/rholo/tree/dev/docs/src/qucalc)) | compute policy: trust levels, discrediting, liquid-democracy weights, the winner |
| **master dictionary** | rholo genesis ([issue #99](https://github.com/rhovision-org/rholo/issues/99)) | display names rooted in your own address (`<addr>/profile/name`) |

**State lives in contracts, computation is native, and no policy lives in a contract.**
Every number rhogov shows about standing or outcome comes from one read-only query that
the node evaluates with its own natives. Anyone can re-run that query and must get the
same answer.

## Part of the RhoVision collective intelligence

RhoVision's vision is collective intelligence: autonomous people, and the bots that speak for them,
thinking and deciding together with no central server, so that a group is smarter than any one of its
members. **Autonomy is the key.** You own your identity, your story, your room and your vote; the
collective is what forms between members who stay themselves. **Trust is built, not assumed:** members vouch for each other, and those ratings form trust networks that weigh what each one says. **There is anonymity in numbers:** groups are people, and what a group shares outward is counts, statistics and results, protecting each member's privacy; anonymous voting within groups is planned for QuantumOS and for public or private chains. EIES research found four things a collective intelligence needs: **privacy, anonymity, autonomy and messaging**. Success follows Einstein's formula, A = x + y + z: work hard (easily), play hard, and keep your mouth shut. Whatever we say in public is a commitment open to criticism, so we speak freely in groups we trust. Personal goals and habits stay private ([success frameworks](https://github.com/rhovision-org/quantum-os/blob/main/docs/success-frameworks.md)). Joining it takes five moves:
**make your bot**, **open your room**, **invite people**, **form groups**, and **query your groups**.
[MyBot.md](https://github.com/rhovision-org/quantum-logical-framework/blob/main/MyBot.md#the-path-into-the-collective) walks through all five, starting with the bot.

**Where rhogov fits:** steps 4 and 5 made durable. A group formed in a room can keep its membership, delegations, trust and votes on chain, where anyone can recompute the outcome and no one can rewrite it.

| Repository | Live | Its part in the collective |
|---|---|---|
| [quantum-os](https://github.com/rhovision-org/quantum-os) | [rhovision-org.github.io/quantum-os](https://rhovision-org.github.io/quantum-os/) | **Your room.** Peer-to-peer rooms where you invite people, form groups, poll and decide, with AI agents as members. Your bot runs here |
| [quantum-logical-framework](https://github.com/rhovision-org/quantum-logical-framework) | [rhovision-org.github.io/quantum-logical-framework](https://rhovision-org.github.io/quantum-logical-framework/) | **The logic underneath**, machine-checked in Lean. Home of [MyBot.md](https://github.com/rhovision-org/quantum-logical-framework/blob/main/MyBot.md), the guide to making your bot |
| **rhogov** (this repository) | [rhovision-org.github.io/rhogov](https://rhovision-org.github.io/rhogov/) | **Groups that outlast a room**: membership, liquid democracy, trust and councils on chain |
| [rholo](https://github.com/rhovision-org/rholo) | [rholo.org](https://rholo.org) | **The record**: the chain node that keeps what a group decides when it has to last. Opt-in; rooms work without it |
| [BYOID](https://github.com/rhovision-org/BYOID) | [rhovision-org.github.io/BYOID](https://rhovision-org.github.io/BYOID/) | **Your identity**, owned by you and carried into every room, group and app |
| [rhobuilder](https://github.com/rhovision-org/rhobuilder) | [rhovision-org.github.io/rhobuilder](https://rhovision-org.github.io/rhobuilder/) | **Your group's apps**: design the new part of a rholo app and reuse what already exists |
| [visual-rhobuilder](https://github.com/rhovision-org/visual-rhobuilder) | [rhovision-org.github.io/visual-rhobuilder](https://rhovision-org.github.io/visual-rhobuilder/) | **See an app design** and its races before anything is deployed, with no wallet |
| [r-gen](https://github.com/rhovision-org/r-gen) | [rhovision-org.github.io/r-gen](https://rhovision-org.github.io/r-gen/) | **Work a community judges together**: claims, validations and provenance (CoEngineers and Ingenesist) |
| [rhovision-org.github.io](https://github.com/rhovision-org/rhovision-org.github.io) | [rhovision-org.github.io](https://rhovision-org.github.io/) | **Rholang documentation**, the language the collective's contracts are written in |
| [jimscarver.github.io](https://github.com/jimscarver/jimscarver.github.io) | [jimscarver.com](https://jimscarver.com/) | **Jim's site.** Talk to Jimbot, the first bot, at [jimscarver.com/talk](https://jimscarver.com/talk/) |

## Serverless

The build is **one self-contained `index.html`** (~230 KB, ~73 KB gzipped). It needs no web
server of its own: open it from disk, IPFS, GitHub Pages or any static host. Its only
network peer is the **rnode HTTP API** you point it at, which answers CORS with `*`. There is
no backend, no relay, no database and no account:

- your **key** is generated in, and never leaves, the browser; it signs deploys locally
  (secp256k1 over Rholo's genesis-bound deploy preimage). Before a signed write the
  browser compares the selected shard's genesis with the accepted chain. Testnet has a
  committed release pin. You can save the key as
  a password-protected keystore file (Web3 Secret Storage v3, which geth and MetaMask
  read) and bring it back from one;
- what the browser remembers is kept **per chain** (node URL + genesis block hash). The
  same key is your identity on every network. When a network is restarted from a new
  genesis, rhogov says so, keeps your identity (or uses a new key there only, if you
  choose) and lists the old chain's communities apart, as from an earlier chain;
- **reads** are `explore-deploy` against the newest block; **writes** are signed deploys whose
  answers come back through `deploy-status` after the inclusion block finalizes;
- an **invite link** carries only the node URL and the three contract addresses.
- **updates**: the build also publishes `version.json` (the commit). An open page checks it
  every 5 minutes and when the tab comes back into view, and offers to reload when it
  differs. A page opened from disk skips the check.

## What you can do

- **Communities.** Start one (installs the three contracts with your key, in one deploy; Start stays disabled until your balance covers its fee, about 0.02 REV)
  or join one with an invite link. Every community is independent.
  An install that hasn't confirmed is remembered, and setup offers to look for it rather than install twice.
- **Groups.** Open or invite-only. Admins invite by name or address (with an optional inbox
  notification) and promote admins; anyone can join an open group. Anyone can ask to join an
  invite-only one: the request shows as pending, and an admin approves it in one step
  (invite, plus a trust rating, plus a council's open votes). Invitations are recorded on
  chain, so they follow the key to any browser; the notification is a separate message.
- **A first run that says what to do.** Home opens with what rhogov is for, and a
  community with nothing in it yet offers the first group to make rather than an
  empty "all caught up". Everything happens inside a group, so that is the first step.
- **Votes.** Approval or ranked choice (instant runoff). Re-vote any time while it's open.
  The opener closes it and records the result, and the page shows whether the recorded
  result **matches the node's tally**.
- **Liquid democracy.** Delegate your vote, for all votes or just one. It flows
  transitively, voting yourself always overrides it, and loops abstain.
- **Web of trust.** Admins start at level 5. A rating can confer at most one level below
  your own, so two strangers can't vouch each other up. Each vote weighs `1 + level`, or
  1 for everyone until anyone rates anyone.
- **Censure.** When ⅔ (and at least two) of the members at or above someone's level
  censure them, their trust drops to 0 and their vouchers are slashed by what they staked.
- **Inbox.** Anyone can message anyone; the sender is stamped on chain from the key, so it
  can't be forged. Counts are public and contents are not served by the read API.
  **Collect** consumes the messages into this browser; the Inbox also keeps a history of
  what you collect (your newest 500, without capabilities), which **Search history** filters
  by sender, kind and subject, a page at a time, answered only to your key (quantum-os#241).
  **Export archive / Import archive**
  moves collected messages between browsers with the same key and community, without
  a deploy or fee. Imports keep existing messages and do not add extra copies on repeat.
  rhogov refuses archive files over 20 MiB to bound parsing, but the amount that can
  actually be saved is limited by the browser's local-storage quota and may be much
  smaller. The readable JSON contains no identity key and is not proof of sender.
  Messages are not encrypted.
  Invitations are shown from each group's on-chain `invited` set (and requests to join from
  its `asked` set), so they appear in any browser with the key even when no note was
  collected there; a note itself stays in the browser that collected it.
  New arrivals raise an alert, a count on Inbox and one in the tab title (one free read
  a minute while visible). Background system notifications are explicit opt-in only: the
  browser permission is requested from the Inbox button, never on first load; if enabled,
  a hidden tab checks about every five minutes. A decline is remembered and not asked again.
  Account offers **Reconsider in Inbox** for a remembered decline; that reset itself never
  opens the browser permission prompt.
- **Multi-stakeholder councils**: see below.
- **Help that knows where you are.** Help in the menu explains the current screen and lists
  next steps from your state (setup, funds, name, groups, votes, inbox). **Report a problem**
  opens a GitHub issue pre-filled with your version, network, community, balance, those
  suggestions and recent errors, never your key.
- **Review before signing.** An Account setting shows the exact rholang before each signature.
  Each action reviews its own term, so two at once can't answer for each other.
- **Writes that may still land are remembered.** A signed action whose finality is still
  unknown is kept with its signature and original genesis across a reload; the same action isn't started again
  until Account's **Check it** finds out what happened.

### Multi-stakeholder councils

Built from rholo's
[multi-stakeholder governance](https://github.com/rhovision-org/rholo/blob/dev/docs/src/qucalc/multi-stakeholder-governance.md)
design:

- **Stakeholder groups.** Users, Developers, Validators, Token holders, Service providers,
  Governance stewards, or your own. Each is a full group with its own admins, trust,
  delegation and censure. People join every group that describes them. The facilitator
  can add a stakeholder group to a council that's already running.
- **Voting power** per stakeholder group is the **median of participants' estimates**
  (each estimate normalised to 100%), so a few extreme estimates can't swing it. An
  estimate that doesn't name a group (one made before the group was added) doesn't count
  for that group, rather than counting as 0. The design
  doc's footnote [c], that validators should weigh more, is decided here by the participants.
- **A facilitated, phased process:** *Prepare* (question, background, options) →
  *Deliberate* (pros and cons per option, with endorsements, ConsiderIt-style) →
  *Decide* (approval vote) → *Record & follow up* (outcome, rationale, action items, and the
  dissent against the outcome).
- **One facilitator, and dissent on the record.** In the EIES experiments, groups with one leader
  reached consensus and groups with two split. A tool that nudged members to agree got perfect
  consensus and worse decisions than their best member's
  ([the account](https://github.com/rhovision-org/quantum-os/blob/main/EIES_Legacy.md#the-computer-leader-and-the-compromise-tool)).
- **Stakeholder-weighted tally.** Within each group, the node weighs that group's members'
  ballots with that group's trust and delegation and names the group's choice
  (`rho:gov:*`). Across groups, the score is Σ voting power × the group's weighted approval
  share. A group that didn't vote adds nothing; its power isn't handed to the others.

Councils need no extra contract. They are conventions over the same three contracts, so
any rgov-core client can read them:

| | stored as |
|---|---|
| council | Group `council-<slug>` |
| stakeholder group | Group `<councilId>.<slug>` |
| voting-power estimates | Issue `<councilId>.weights` (mode `estimate`; a ballot is `["<groupId>=<percent>", …]`; its title is the council's purpose) |
| a vote's description | Issue `<voteId>.about` (mode `about`, empty roll; its title is the text, in a small Markdown subset; shown only when its opener is the vote's opener) |
| decision | Issue in the council (mode `approval`) |
| pros and cons | Issue `<decisionId>.args` (options are `pro\|<option>\|<text>`; ballots are endorsements; its title is the background) |
| phase and decision of record | the facilitator's entry in the decision's `results` |
| where a council sits in a loaded template | Issue `<councilId>.definition`, its title URI-encoded JSON `{parent, source, def?}`; the first council created holds the whole definition |
| request to join a group | membership of the open, hidden Group `~asks:<groupId>` (the asker joins it by their own key; pending = on it, not a member, not invited) |

Where councils are going: [RhoGov process orchestration](docs/process-orchestration.md).

## Interop with quantum-os

The contracts are the ones `/gov chain` uses in a quantum-os room. Point the room at a
community's contracts (**Community → Where {name} lives, and entering contracts by hand**) with
`/gov chain inbox|group|issue <uri>`, or add a room's contracts from the same place
(**Community → Enter contract addresses by hand**).
Both then read and write the same groups, delegations, ratings and ballots.

### Where the quantum is

rhogov is one place where four ideas from the
[Quantum Logical Framework](https://github.com/rhovision-org/quantum-logical-framework) show up.
A page stating them once for every repository is proposed in
[quantum-os#361](https://github.com/rhovision-org/quantum-os/pull/361). In rhogov, each is a reading of a mechanism already described
above, not a new claim about what that mechanism does:

- **An a priori database of the possible.** An issue's options and every member's delegation, ratings
  and ballot are held as data in the contracts, so what the community *could* decide is all on record
  before anything is decided.
- **Native active inference.** Standing, weights and outcomes are computed by the node's `rho:gov:*`
  natives in one read-only query (`standingProgram` in `gov.ts`), never by policy in a contract.
  Calibrated weights from a maximum-relative-entropy (MrE) update are proposed, opt-in, in
  [#119](https://github.com/rhovision-org/rhogov/issues/119); they are not built, and depend on the
  `rho:mre:update` native scoped in [rholo#562](https://github.com/rhovision-org/rholo/issues/562).
- **Strange loops, or reflection.** Anyone can read the community's own record back and recompute
  its standing and results from it. The result is a reading of that record, not a claim on top of it.
- **History selection.** What lands on chain is the community's selected history: the votes that
  were cast and the outcome the natives compute from them. That is what the community decided, not
  evidence that the decision is right: agreement with no observation behind it carries no information
  ([quantum-os#354](https://github.com/rhovision-org/quantum-os/issues/354), CC0).

## Networks

rhogov opens on the public **Rholo testnet** (`https://testnet.rhobot.net`), a multi-validator
network. A newcomer creates a key, gets test REV from its faucet (the one
[r-wallet](https://rhowallet.org) uses), and can then start a community. The **Rholang
playground** (`https://playground.rhobot.net`), a public rholo dev chain with a faucet, a
**local node** or any other rnode URL can be chosen instead. A browser that already chose a
network, or has a community open, stays where it is.

The playground's genesis predates the master dictionary, so display names can't be
published there. rhogov detects that and keeps a **name list per community** instead:
an open group (`~names`, hidden from the group lists) whose members' labels are their
names. Each label is set by its own key (`join` is a self verb); a name belongs to its key,
so signing in with a key elsewhere brings its name back. Names are case-sensitive, never
start with a digit (addresses do), and are unique
within a community (checked by the app before it signs).

## Run it

```sh
npm install
npm run dev          # http://localhost:5180, against any rnode
npm run build        # dist/index.html, the whole app in one file
```

You need an rnode with its HTTP API reachable from the browser: `--api-host`, port 40403.
For a disposable local chain with funded throwaway keys, clone Quantum OS beside
this repo and use the exact checkout pinned in the nightly `localnet` job:

```bash
git -C ../quantum-os fetch origin 86277d2f2923c6e6dd67c7b0255a7f02e6e0db29
git -C ../quantum-os switch --detach FETCH_HEAD
fixture_dir=$(mktemp -d)
QOS_RNODE_DATA="$fixture_dir/data" bash ../quantum-os/scripts/localnet/run-node.sh --rhogov --fresh
```

This mode builds the pinned Rholo source that includes the genesis-bound HTTP
fix from Rholo #727, checks the embedded revision and logs the binary SHA-256.
See Quantum OS's `scripts/localnet/README.md` for build dependencies. Give the
fixture at least four logical CPUs so Rholo can serve exploratory reads. The funded
`alice`, `bob`, `carol` and `dave` keys are for testing only.

## Tests

```sh
npm test                              # rgov-core selftest (135 checks) + unit tests
npm run test:chain                    # the Gov API against a live node (32 checks)
npm run build && npm run test:e2e     # the built file:// app in Chromium, 2–3 people at once
RHOGOV_NODE=https://playground.rhobot.net npm run test:e2e -- newcomer   # fresh key + faucet
```

Both suites default to `http://127.0.0.1:40403` and need the funded localnet keys.
To select a different node, set `RHOGOV_NODE` for `test:e2e` or pass
`npm run test:chain -- --node <url>`. To serve the built app over local HTTP for
browser testing, set `RHOGOV_APP_URL` to the URL of the served `dist/index.html`. Behind an
intercepting proxy, set `RHOGOV_PROXY=1` for the browser tests and
`NODE_USE_ENV_PROXY=1` for the Node ones.

GitHub Actions runs the browser tests every night (`.github/workflows/e2e.yml`), once
against the pinned Quantum OS fixture above and once against the Playground. A failure
on the Playground with the local run green means the playground
changed, not rhogov. **Run workflow** on the e2e workflow starts it by hand.

## Layout

```
src/chain/   keys.ts (identity, signing)   node.ts (rnode HTTP, value decoding)
             gov.ts (typed RGov API + the standing/outcome query)
             council.ts (multi-stakeholder conventions + combination)
             profile.ts (names in the master dictionary)   rgov-core.js (vendored)
src/ui/      setup, home, groups, votes, council, inbox, settings, kit (shared widgets)
tests/       chain-check.ts (live API)   unit.ts   e2e/ (Playwright)
```

## Known limits

- **Rolls are snapshots, and the opener can change them while a vote is open.** An issue isn't
  bound to a live group instance: it carries its own list of who may vote, fixed at the moment it
  opened. The opener adds newcomers with one click ("Add N new members to the vote"). **That write
  replaces the list**, and the contract permits it right up until the vote is closed — rhogov asks
  first and says what changes, but nothing on chain prevents an opener from adding or removing voters
  after ballots exist. Those who already voted keep their ballot; a newcomer's weight is counted from
  the moment they are added. See `docs/audit/register-redteam.md` RT-02 and quantum-os#244.
- **A group's creator is labelled with the group's name** by the Group contract. rhogov
  shows dictionary names instead, which is why your name is published once on first use.
- **Ballots are public.** That's on purpose: it's what makes the tally verifiable.
- **The phase of a council decision is advisory.** The facilitator records it, and the Issue
  contract itself only knows open, locked and closed.
- **Reads use the newest block**, not the last finalized one, so you see your own vote
  immediately; on a multi-validator net a very recent block can still be orphaned.
- **The list of communities you use is browser-local.** A community is a set of contract
  addresses, and there is no on-chain registry of them. The invite link is the portable
  artifact: open it (or enter the addresses) on another device. Group membership,
  invitations and council seats themselves are on chain.
- **A community keeps the contracts it was installed with.** Group/4 and Issue/4
  (quantum-os#247–#250) added withdrawing an invitation (`uninvite`), a guard against a group
  losing its last admin, a public log of every change to a vote's roll, and an opener-only
  result. Communities installed before them have none of these: there an invitation stays
  published until the invitee joins, and rhogov warns where the newer contracts refuse.
  rhogov asks the Issue contract which it is talking to and shows only what it supports.
  A withdrawn invitation leaves the group's state but not the chain's history. Declining is
  not a chain state, so rhogov does not pretend to remember one.

## License

[Apache-2.0](LICENSE). `src/chain/rgov-core.js` is vendored from quantum-os, also under
Apache-2.0.
