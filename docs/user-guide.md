# rhogov user guide

[rhogov](https://rhovision-org.github.io/rhogov/#/) helps a group of people decide things together on Rholo. You can vote,
hand your vote to someone you trust, vouch for each other, hold each other to
account, send each other messages, and run decisions across several kinds of
stakeholders. Everything is recorded on the blockchain, and no administrator
sits in the middle.

This guide walks through rhogov the way you'll meet it. You don't need to know
anything about blockchains to follow it.

[Click here](https://rhovision-org.github.io/rhogov/#/join?c=eyJuYW1lIjoiY29sYWIiLCJub2RlIjoiaHR0cHM6Ly9wbGF5Z3JvdW5kLnJob2JvdC5uZXQiLCJpbmJveCI6InJobzppZDpwNHdxN29xdGViNWdwN280Y3I4bjN1Y3E3bWNyOWRkZ2F5Z2ttZXd1cG1qM2d5Y3B3ZmFvIiwiZ3JvdXAiOiJyaG86aWQ6bzh3cmg5azVicG9kcmZyank3ajRkeG1pcmNtcXQ3ZTZkOXBxZXV0dWQ2ZGI1Y3hhZ3l5byIsImlzc3VlIjoicmhvOmlkOjR4ZGpzd2d3NjNuaHF0Nmo2cHF1cnlxN2d1czduM2ltemRubnpmY3gzNzVldWpzaHlwN28ifQ) to join the [RhoVision community](https://opencollective.com/rho-vision-community) rhogov on the rholang playground.

**Contents**

1. [Getting started](#1-getting-started)
2. [Communities and invitations](#2-communities-and-invitations)
3. [Groups](#3-groups)
4. [Voting](#4-voting)
5. [Delegating your vote](#5-delegating-your-vote)
6. [Trust](#6-trust)
7. [Censure](#7-censure)
8. [Inbox](#8-inbox)
9. [Councils: decisions across stakeholder groups](#9-councils-decisions-across-stakeholder-groups)
10. [Your account and your key](#10-your-account-and-your-key)
11. [What is public, and what it costs](#11-what-is-public-and-what-it-costs)
12. [Troubleshooting](#12-troubleshooting)
13. [Glossary](#13-glossary)

---

## 1. Getting started

Open [rhogov](https://rhovision-org.github.io/rhogov). The first screen walks you through three short steps.

![The welcome screen](images/welcome.png)

**Step 1: choose a network.** A network is the blockchain your community uses.
The **Rholo testnet** is selected for you. It's the shared public test network,
it's free, and it runs on test money. The **Rholang playground** works the same
way on a separate development chain. Pick another network only if your
community told you to.

**Step 2: your identity.** Type the name you'd like others to see, then press
**Continue**. rhogov creates a *key* for you in your browser. The key is your
identity: it signs everything you do, and it never leaves your device. There's
no account, no email and no password. (Already have an RChain key? Choose **I
have a key** and paste it, or choose its keystore file and type its password.)

Once your key exists you'll see your balance. On the playground or the testnet,
press **Get test REV**. A moment later you'll have enough to act. (The testnet
faucet is the same one in [r-wallet](https://rhowallet.org), the RChain web
wallet, so you can also use it from there.) Every action costs a tiny fee,
paid in REV (see [section 11](#11-what-is-public-and-what-it-costs)).

**Step 3: join or start a community.** Open the invite link someone sent you.
If you're new, press **Get started**; the link already supplies the network and
community, so setup asks for your name and key. If the invite points to a network
you have not chosen before, review its address and tick **I recognise this network
and trust whoever sent the invite** before continuing. Otherwise choose
**Start a new community** (next section). To resume an unconfirmed install, see
[section 2](#2-communities-and-invitations). For waiting, retry and fee messages,
see [Troubleshooting](#12-troubleshooting).

Then you land on **Home**. It opens with what rhogov is for, and says what needs you
now: votes waiting for your ballot, invitations, new messages. A community with
nothing in it yet says so, and offers the first thing to do — a group — rather than
telling you that you're all caught up. Everything in rhogov happens inside a group:
who belongs, what they decide, and how much each vote weighs.

> **Back up your key** (Account → Save keystore file) once you've set up. If you
> clear your browser's data without a backup, that identity is gone.

## 2. Communities and invitations

A **community** is everyone who uses the same set of governance contracts on the
same network. A community can hold any number of groups and councils.

**Starting one.** Give it a name and press **Start community**. rhogov installs
three small contracts with your key (Inbox, Group and Issue), in one deploy
that needs a block and about 0.02 REV for its fee. A slow or stalled network can
take longer. Installing them gives you no special power: you're an ordinary member
like everyone else.

**An install that has not confirmed.** rhogov remembers the submitted install
signature and community name in this browser, for the network and your address.
Even after closing the tab, return with the same key and network, choose
**Start a new community**, and use **Look for “name”**. It checks whether that
earlier deploy was carried; it does not submit another install or charge another
install fee. When the install is confirmed, rhogov adds the community and opens
its groups. If its outcome is still unknown, it stays remembered.

**Forget it and start fresh** discards that local reminder; it does not cancel
the earlier deploy. If you install again and both deploys land, you pay for both.
The reminder stays only in this browser: clearing its data, using another
browser, or choosing another key or network will not show the same reminder.
For waiting, retry and fee messages, see [Troubleshooting](#12-troubleshooting).

![Starting a community](images/start-community.png)

**Inviting people.** Go to **Community** and copy the invite link. Send it any
way you like. It holds only the network address and the contract addresses,
nothing secret. Whoever opens it is asked only for a name and a key (the invite
already says which network and community), then lands straight in the community.

**An invite to a network you didn't choose.** An invite can name any network
address. If it isn't one of rhogov's networks, one you picked yourself, or one a
community of yours already uses, the invite page says so prominently: everything
you do in that community would be signed and sent there. You have to tick "I
recognise this network…" before going on. Only do so if you trust whoever sent it.

![The invite link](images/invite.png)

You can belong to several communities; switch between them on the **Community**
page. That list is kept in this browser, not on chain — a community is just a
set of contract addresses. On another device, open a community's invite link
(every row on the switch list has a copy button) or enter its addresses by hand.
Your group membership, invitations and council seats are on chain and follow
your key wherever you sign in.

The same page has a closed section, **Where it lives, and entering contracts by
hand**, holding the network address and the three contract addresses. You only
need those to wire rhogov to a quantum-os room (`/gov chain inbox|group|issue`),
or to add a community by pasting addresses instead of opening an invite.

## 3. Groups

A **group** is a set of people who vote together. Open **Groups** to see the
groups you're in and the others in the community.

**Create a group** with **＋ New group** and choose who can join:

- **Open**: anyone in the community can join.
- **Invite only**: an admin invites people, and they join when they're ready.
  Anyone can also **Ask to join** from the group's page.

![Creating a group](images/new-group.png)

Wherever you choose a person (inviting, messaging, delegating, finding a member),
start typing their name: the names that start with what you've typed are offered.
Typing a number instead looks for an address. Someone can be found by name once their name is
on the community's list, which happens by itself with one small deploy once they
have a little REV. Until then their Home page says "Others can't find you by
name yet", with a **Get test REV** button where the network has a faucet.

Whoever creates a group is its first **admin**. Admins can invite people (with
an optional message to their inbox) and make other members admins. To invite
someone, start typing their **name** and pick it from the names offered
or paste their **REV address**. An address works even for someone who isn't in
the community yet; a name must belong to exactly one person here. Admins have
no extra say in votes, apart from the trust they start with
([section 6](#6-trust)).

**Asking to join.** On an invite-only group you're not invited to, press **Ask
to join**. Your address goes on the group's request list, which anyone can read,
and the page then says you're waiting for an admin. Admins see "N people are
asking to join" on Home and in Help, and on the **Members** tab each request is a
row marked **Pending approval**. **Approve…** does everything in one step: it
invites the person and, if you choose a level, records how much you trust them
([section 6](#6-trust)). They then see "You're invited to join" on Home and join
with one click. An approval writes their address into the group's public state;
a request you don't approve simply stays pending.

**Invitations are chain state.** An invitation records your address in the
group's public state, so it follows your key to any browser or device, and it
stays until you join. The note an admin can optionally send is a separate inbox
message: collecting it keeps it in that browser only, and deleting the note does
not cancel the invitation. rhogov shows the invitation as pending in the group
and in your Inbox until you join.

**Withdrawing an invitation.** Until the person joins, an admin can press
**Withdraw** beside their address under "Invited, not joined yet" on the
**Members** tab. That removes it from the group's state, though the deploy that
made it stays in the chain's history. Communities set up before late October 2026
run older contracts with no way to withdraw an invitation, so there the button
doesn't appear and the invite dialog says so.

**The last admin.** A group needs at least one admin, or nobody could invite or
promote anyone again. So the only admin of a group can't leave while others
remain: make someone else an admin first. The group's contract enforces this on
communities set up since late October 2026; on older ones rhogov warns instead.

A group's page has three tabs: **Votes**, **Members**, and **About** (its
settings, and **Leave group**).

## 4. Voting

Open a group and press **＋ New vote**. Write the question, an optional
**description**, add at least two options, and choose how people vote.

The description is for whatever people need to know to vote: background, and
links to anything they should look at (a design, a document, a discussion).
It takes a little formatting: `**bold**`, `*italic*`, lists starting with `-` or
`1.`, `` `code` ``, and links, either pasted as `https://…` or written
`[label](https://…)`. **Preview** shows how it will look. Only web links work,
and pictures aren't shown inline: displaying one would make rhogov fetch it
from someone else's server, and rhogov talks to nothing but your node. Link to
the picture instead. Files can't be uploaded, for the same reason; put them
somewhere people can reach and link them. The description is stored on chain
with the vote, in plain text anyone can read, and can't be edited after the
vote opens.

The ways people can vote:

- **Approval**: tick every option you're happy with. The option with the most
  support wins.
- **Ranked choice**: put options in order of preference. If no option has a
  majority, the last-placed option is removed and its votes move to each voter's
  next choice, until one wins (an *instant runoff*).

![Opening a vote](images/new-vote.png)

Everyone who was a member when the vote opened can vote. People who join the
group later are added too, as long as nobody has voted yet: the next time the
person who opened the vote looks at it, rhogov adds them (only the opener can
change who may vote, so it happens on their visit). Once voting has begun, the
opener adds newcomers with **Add N new members to the vote**, because changing
who may vote mid-vote is shown to everyone on the vote's page. Help reminds the
opener when people are waiting. You can change your vote any time until voting
closes. Anyone can **suggest another option** while
it's open.

**Results.** The **Standing so far** panel shows each option's support and the
current leader. The node itself does the counting: nobody (not the person who
opened the vote, not this app) tallies votes by hand. Open **Who voted, and with
what weight** to see each ballot and how much it counts for.

![A vote in progress](images/vote.png)

**Closing.** Whoever opened the vote can **Close voting and record result**. The
result is saved on chain under their name together with the weights the node
tallied it over, and a badge showing whether it **matches the node's tally**.

Only the ballots freeze when a vote closes. Trust, disputes and delegations keep
moving, so the node's tally can read differently later with nothing having been
tampered with — the record is the node's answer at the moment it closed, over the
weights kept with it, and that is what decided. A "reads differently now" badge is
not evidence of tampering.

**Joined late?** If you joined a group after a vote opened, you're not among the
people it's open to yet. The person who opened it sees an **Add N new members to
the vote** button. Who a vote is open to can be changed while it's open; ballots
already cast are not re-weighed.

## 5. Delegating your vote

Can't follow every decision? **Delegate** your vote to someone you trust:

- On a group's **Members** tab, press **Hand my vote to someone** to choose a
  delegate for *every* vote in that group. The same card tells you how many
  individual votes you've handed over separately, and where to change them.
- On a single vote, press **Hand this vote to someone** to choose someone for
  *just that vote*. It overrides your usual delegate there.

How it works:

- If you don't vote, your vote goes to your delegate.
- If your delegate doesn't vote either, it passes on to *their* delegate, and so
  on.
- **Voting yourself always wins.** Your own ballot replaces your delegation for
  that vote.
- A delegation that loops back on itself is ignored, and those votes aren't
  counted.

You can **take it back** at any time.

## 6. Trust

Votes can be weighted by **trust**, so people the group trusts more count for a
little more. Trust starts at zero for everyone, which means **one person, one
vote**, until someone rates someone.

- Admins start at the top level, **5**.
- On the **Members** tab, press **Rate** next to someone and pick a level from
  0 to 5.
- **You can give at most one level below your own.** Two newcomers can't vouch
  each other up; trust flows down from the admins.
- Each vote counts for **1 + the voter's trust level**.

![Rating a member](images/rate.png)

The Members tab shows each person's level as small bars, who they vote through,
and how many votes they carry for others.

![The members list](images/members.png)

## 7. Censure

Trust can be withdrawn. If you think someone's trust is undeserved, press
**Dispute their trust** next to them. The chain, and the rest of this section, call that a
*censure* — the button says what it does instead.

- Only censures from members **at or above that person's trust level** count.
  Lower-trust members can't gang up on higher-trust ones.
- When **two-thirds** of those members (and at least two people) censure someone,
  their trust drops to **0**.
- Everyone who vouched for them **loses the trust they staked** on them. Vouch
  carefully.

You can **Withdraw censure** at any time, and the effect lifts if support falls
below two-thirds.

## 8. Inbox

Anyone in the community can send you a message, and you can message anyone.
Press **✎ New message**, type the person's name (or paste their REV address),
and send.

- The sender's name is attached by the contract itself, so it can't be faked.
- Anyone can see *how many* messages you have waiting, but the contents aren't
  shown to them.
- **Collect** takes your messages out of the chain and keeps them in your
  browser. After that they're gone from the chain, so nobody else can take them.
- **Read, leave on chain** shows your waiting messages without collecting
  them, so you can read them from any browser signed in with your key, as often
  as you like. Each read is a signed action with a small fee. The messages aren't
  kept in the browser, and they stay in chain state, unencrypted, until you
  collect them.
- **Invitations and requests to join** appear in their own section, read from the
  group's on-chain state. They show up in any browser signed in with your key —
  even if the note that announced one was collected somewhere else — and their
  status tracks the group live: waiting for you, waiting for an admin, already a
  member, no longer open, or the group couldn't be read. A note is a message: it
  lives only in the browser that collected it, and deleting it doesn't cancel the
  invitation or the request.
- **You're told when something arrives**, wherever you are in the app: an alert
  with an **Open Inbox** link, a count next to **Inbox**, and the count in the
  browser tab's title, e.g. "(2) rhogov". While the tab is visible, the app checks
  about once a minute (checking is a free read, nothing is signed).
- **Background system notifications are optional.** Inbox offers **Enable
  notifications**; only pressing that button can open the browser's one-time
  permission prompt. rhogov never asks on first load. If enabled, a hidden tab
  checks about every five minutes and raises a system notification when the waiting
  count increases. Choosing **No thanks**, dismissing the permission prompt, or
  denying it is remembered and rhogov does not ask again on later loads. To change
  that remembered choice, open **Account → Inbox notifications → Reconsider in
  Inbox**. Reconsidering does not itself request permission; the browser prompt can
  still open only after you press **Enable notifications**. If the browser has
  blocked notifications for the site, change that permission in the browser first.
- **Collected messages live in the browser that collected them.** Collecting
  removes them from your inbox on chain, and clearing this browser's site data
  deletes this browser's copy.
- **The Inbox also keeps a history of what you collect.** Press **Search history**
  to look through it from any browser with your key: filter by sender (a name or
  an address), by kind (messages or invitation notes) and by words in the subject
  (capitals count), newest first, a page at a time with **Older messages**. The
  contract answers your history only to your key, so each search is a signed read
  and costs a small fee. It keeps your newest 500 messages and none of the
  capabilities a message may have carried. **Delete from history** removes one
  for good. The history is not encrypted, just like messages waiting to be
  collected. A community set up before this version of rhogov has no history;
  the search says so.

**Move collected messages to another browser.** In Inbox, press **Export archive**
to download a JSON file for your current address and community. It contains
collected messages only, not your key or messages still waiting on chain. Keep
it private: anyone with the file can read its messages. Export does not delete
anything from this browser.

In the other browser, bring the **same key**, join the **same community on the
same node URL**, then open Inbox and choose the file under **Import archive**.
Check the message count and press **Import messages**, or Cancel to leave the
archive unchanged. Existing messages stay. Importing the same file again adds
no extra copies; identical messages already repeated in an archive stay repeated.
The file must match your address, node URL and all three contract addresses.

Malformed, unsupported or mismatched files are refused before anything is saved.
If an archive was created by a newer rhogov format, rhogov tells you to update
instead of describing the file as damaged. rhogov refuses archive files over
**20 MiB** to bound parsing, but that is not a promise that the browser can store
20 MiB: its local-storage quota may be much smaller. If storage is full or
unavailable, the existing messages are kept and the import reports that it could
not be saved.

If this browser already contains older, invalid or oversized local message data
that cannot pass the current transfer validation, rhogov leaves it untouched and
tells you to keep that browser data and update rhogov or report the problem.

Export and import are local operations: no signature, deploy or fee, and nothing
is restored to the chain. They do not read uncollected messages on another
device; for a record on chain, use **Search history**. Files can be edited, so an imported message is not
proof of who sent it. Clearing this browser's site data still deletes its local
archive; keep your file separately if you want a backup.

![The inbox](images/inbox.png)

> Messages are **not encrypted**. Until you collect them they sit in the chain's
> data, where a determined person could read them. Don't send secrets.

## 9. Councils: decisions across stakeholder groups

Some decisions affect very different groups of people: users, developers,
validators, token holders. A **council** gives each of those groups its own voice
and lets everyone decide together how much weight each voice gets.

Where councils are going next (reusable components, process templates, and a
hierarchy of councils for rholo governance) is described in
[RhoGov process orchestration](process-orchestration.md).

### Setting one up

Open **Councils** and press **＋ New council**. Give it a name and a short
statement of purpose (what it decides, and what it doesn't). Then pick its
**stakeholder groups**: Users, Developers, Validators, Token holders, Service
providers, Governance stewards, or your own. Invite-only groups are for
stakeholders whose standing should be checked, such as validators.

The person who creates a council is its **facilitator**. They start out as a
member of every stakeholder group, so they should **leave the ones they don't
belong to** (Stakeholder groups tab).

Agree on who the facilitator is before you start, and keep it to one person. In
the EIES research on online groups, groups with one leader reached consensus and
groups with two split. Agreement isn't the goal by itself, so write objections
down as pros and cons, and record the dissent with the outcome.

### Loading a template

A **template** sets up a whole structure of councils at once. Open **Councils**
and press **Load a template…**. Paste a council definition, choose a `.json`
file, or press **Start from the rholo template**, which declares a network
council where every rholo stakeholder group has a voice and issue councils
under it (node upgrades, protocol proposals, treasury, fees, integration
standards, charter and appointments).

rhogov checks the definition before anything is signed and lists what it will
create. If something is wrong, it says what to fix and creates nothing; a
council that already exists in the community is never written over. The
councils it creates now take two deploys: one for all their groups, one for
their voting-power estimates and the definition itself.

A council marked **later** isn't created until it's needed. Its parent's page
lists it under **Councils under this one**, and the facilitator presses
**Create it now** the first time a question of its kind comes up. A council
created from a template says which council it's part of.

**Export as a template**, at the foot of any council's page, saves that council,
the councils under it and any not yet created as a definition file another
community can load. The format is described in
[RhoGov process orchestration](process-orchestration.md#the-council-component-deciding-how-we-decide).

### Voluntary collective intelligence charter

The **Principle of Voluntary Collective Intelligence** protects each member's
control over participation, delegation, dissent, forking and exit. It appears in
the template preview and on the council page. New councils loaded from a
definition, including deferred sub-councils, record the versioned charter. A
version-1 file without a charter receives the default on load. Export includes
the charter. Existing councils without a stored charter show the principle as
RhoGov's design commitment.

A Council decision ratifies a record or a voluntary allocation. Only the
member's explicit and revocable opt-in can create a commitment to act. Leaving a
stakeholder group, declining an invitation and withdrawing delegation carry no
governance penalty under the charter. Current exit controls and their limits
are listed below. [Charter proposal](https://github.com/rhovision-org/rhogov/issues/132) · [Quantum OS companion](https://github.com/rhovision-org/quantum-os/issues/366)

| Phase | Safeguard | Status and current behavior | Follow-up |
|---|---|---|---|
| Before and during voting | Scoped, revocable delegation | **Implemented.** Each stakeholder group has its own standing and issue-specific delegations. A direct vote overrides delegation. Cycles without a direct vote abstain. [Group controls](../src/ui/groups.tsx) · [Group contract](../src/chain/rgov-core.js) | |
| Estimate and deliberate | Blind ideation | **Open.** Estimates and arguments are visible as they arrive. A sealed first round needs commit and reveal boundaries. [Council UI](../src/ui/council.tsx) | [#133](https://github.com/rhovision-org/rhogov/issues/133) |
| Deliberate and record | Preserved dissent and forkable outcomes | **Partial.** The record links to the public deliberation and displays objections to the chosen option. A stakeholder-authored minority outcome needs its own durable reference. [Council UI](../src/ui/council.tsx) | [#123](https://github.com/rhovision-org/rhogov/issues/123) |
| Record and follow up | Explicit opt-in commitments | **Partial.** The charter and record form make follow-up voluntary. Action items are record text. A member-signed commitment and revocation path are open. [Council UI](../src/ui/council.tsx) | [#135](https://github.com/rhovision-org/rhogov/issues/135) |
| Decide | Consent with reasoned objections | **Open.** Council decisions use an approval ballot and trust-weighted phase gates. A specific consent instrument needs objection handling. [Phase gates](../src/chain/gates.ts) | [#136](https://github.com/rhovision-org/rhogov/issues/136) |
| Join or exit | Voluntary membership and withdrawal | **Partial.** Joining is the invitee's action. They may decline by leaving the invitation unused. Group/4 lets an admin withdraw an invitation and protects the last admin while other members remain. Members can revoke their delegation. [Inbox](../src/ui/inbox.tsx) · [Group contract](../src/chain/rgov-core.js) | [#134](https://github.com/rhovision-org/rhogov/issues/134) |
| Deliberate and decide | Liquid trust and epistemic tagging | **Partial.** Each chamber uses its own trust weights. Evidence tagging is tracked in the companion room work. [Council tallies](../src/chain/gov.ts) | [quantum-os#370](https://github.com/rhovision-org/quantum-os/issues/370) |
| Any phase with agent assistance | Human-sponsored capability bounds | **Open.** Agent assistance has to respect the same charter when a room hands an outcome to a Council. Scoped agent grant enforcement is tracked in the room layer. | [quantum-os#373](https://github.com/rhovision-org/quantum-os/issues/373) |

QLF C34–C39 supply results in their respective models about repertoire,
subsidiarity, revocation, replicated evidence, synthesis and dissent. The
social readings are conjectures. The Council charter is a governance design
commitment. [QLF social principles and Lean links](https://github.com/rhovision-org/quantum-logical-framework/blob/71d38a87a3ffa881eccc56f17c17d8d79d7f4c15/Social_Principles.md)

### Joining

On the **Stakeholder groups** tab, tick every group that describes you and press
**Join**. If you're both a developer and a token holder, join both; your ballot
then counts in each. For an invite-only group (validators, say) the tick reads
"ask to join": the same press asks the facilitator to let you in, and the
council's page says you're waiting. Once they approve, it says "You're approved
for …" with a **Join** button. Each stakeholder group is a normal group, with its own
members, trust, delegation and censure (**Members & trust →**). Your seat is
ordinary group membership on chain, so it follows your key to any browser; an
invitation to a stakeholder group appears like any other group invitation.

**Decline invitation** in the Inbox or group view clears your invitation and any
pending join request on communities that support voluntary exit. To leave a group,
open **Members & trust → About → Leave group**. Leaving withdraws both standing
and issue delegations to and from your seat. While you are out, the group's live
Council tally excludes your ballots. Signed ballots and closed decisions stay in
the record, and rejoining does not restore withdrawn delegations.

If you are the last admin and others remain, ask a member to use **Offer to take
over as admin** on the group's About tab. You can then select that member and
leave. The handoff and exit are recorded in one transaction.

### Voting power

How much should each stakeholder group's view count? Everyone decides. On the
**Voting power** tab, set the sliders to your estimate and submit. Each group's
power is the **middle value (median)** of everyone's estimates, so a few extreme
estimates can't swing it.

![Voting power](images/council-power.png)

### A sealed first round

When a community's Issue contract supports sealed rounds, the facilitator can
open one before collecting the first voting-power estimates or initial pros and
cons. Set a commit window and a reveal window in blocks. Participants can submit
a private commitment, withdraw it before revealing, or sit out. Use the same
browser and signing key to reveal your saved entry during the reveal window.

The contract verifies each reveal against its author's commitment. The Council
displays the verified entries after the round is finished. Anyone can finish
the round once the reveal window ends, including when some people miss it. The
normal public deliberation and voting workflows can then continue. Communities
using an earlier Issue contract retain their existing public workflows.

### Adding a stakeholder group later

A council can grow. The facilitator opens the **Stakeholder groups** tab and
presses **＋ Add a stakeholder group**, then picks one of the suggested groups
the council doesn't have yet, or names their own, and chooses whether it's
invite only. The facilitator becomes its first admin and member, so they should
leave it if they don't belong to it.

Estimates made before the group existed don't mention it. They still count for
the other groups, but not for the new one, so its power is the median of the
estimates that do include it. Until someone includes it, it has 0%. The
**Voting power** tab says which groups were added after estimates were made;
update your estimate to include them. The new group's members can vote in open
decisions once the facilitator adds them, but the group's votes carry no weight
while its power is 0%.

### A decision, step by step

The facilitator starts a decision with **＋ New decision**: the question, the
background (the problem and what success looks like), and the options. It then
moves through four phases. A phase moves on **by itself** when its **gates** hold,
so nobody has to wait for the facilitator to notice; the decision page lists what
the current phase is waiting for:

1. **Prepare**: the facilitator frames the question and the options.
2. **Deliberate**: everyone adds the strongest **points for and against** each
   option and **👍 endorses** the points they find convincing, whichever way
   they'll vote.
3. **Decide**: voting opens once the board has at least **two points** and **two
   people** endorsing them (the facilitator can also open it early). Everyone ticks
   the options they can live with. Once **every stakeholder group has voted** and one
   option has at least **two-thirds of the trust-weighted score**, the page says the
   trust gate is met and the decision is ready to record.
4. **Record & follow up**: the facilitator records the **decision of record**:
   the outcome, the reasoning, and the **action items** (who does what, by
   when, if they explicitly volunteer). Points made against the chosen option
   are kept as **recorded dissent**. A recorded action item does not grant
   anyone permission to act for the member.

Gates are checked by every browser against the same public data, and nothing is
written when one is met: if support falls below the gate before the decision is
recorded, the page goes back to voting. A facilitator who takes a decision **Back
to deliberation** holds it there until they let the gates move it again.

![Pros and cons](images/council-deliberation.png)

### How the result is worked out

Within each stakeholder group, the votes are weighed by *that group's own* trust
and delegation, and the node names the group's own choice. The overall score for
each option is:

> sum, over all groups, of (the group's voting power × the share of that group's
> weighted vote that approves the option)

A group that hasn't voted adds nothing, and its power isn't handed to the others.
So a missing voice shows up as missing support.

![Results by stakeholder group](images/council-results.png)

![The decision of record](images/council-record.png)

After the decision closes, an eligible participant can **Opt in** to one of
its recorded actions and name the signing key that may record use of the
commitment. Their own key is the default. A participant can **Withdraw** until
the executor uses it. **Record use** checks the live commitment in the same
transaction that records use, so a response read earlier cannot authorize a
withdrawn commitment. The decision, dissent and commitment history stay visible.

**New participants.** People who join a council after a decision opened can
read it, but can't add points, endorse or vote until the facilitator adds them.
They see "You're waiting to be added to this decision", and who adds them.

The facilitator sees them as **waiting**: on the council's list of decisions
("2 waiting to take part"), and at the top of the council and of each decision,
one row per person, with their stakeholder groups. People asking to join an
invite-only stakeholder group are on the same list, marked **Pending approval**,
and Home tells the facilitator they're there.

**Approve…** on a row brings that person in, one person at a time, in one step:
it invites them into the stakeholder groups they asked for, records how much you
trust them where you're a member too (pick "Don't rate them now" to skip it),
and adds them to the open votes on that page. It's two deploys, one for the
groups and one for the votes, from one press. There's an **Add all** for adding
everyone waiting to the votes at once, when that's what you want.

**Invite someone to a stakeholder group** on the same card brings in someone
new: they get a message with a link, and show as waiting once they've joined.
People this community already knows but the council doesn't (their name is on
the community's list, or they're in one of its other groups) are listed at the
top, so you can pick them rather than type; anyone else you type by name or
paste their address. Someone already invited to the stakeholder group you chose
is marked **invited**.

## 10. Your account and your key

On **Account** you can:

- change your display name. Everyone sees you by your name (never your address), and
  only your key can set it: in the chain's name directory where the network has
  one, otherwise on the community's own name list. A name must be **unique in
  the community**: if someone already has it, you're asked to pick another.
  Capitals count ("Jim" and "jim" are different names), and a name can't start
  with a number (that's how addresses start). Names that *look* the same count as
  the same: "Adα" (with a Greek α) can't sit beside "Ada", and a name can't mix
  alphabets or contain invisible characters. If two people already share a
  name, both are numbered, "(1)" and "(2)"; the numbers don't say who was first. **Your name belongs to your key**:
  sign in with the same key on another device and its name comes with it,
  whatever you typed there;
- copy your **address**: give it to people who want to invite or message you;
- check your **balance** and, on the playground or testnet, **Get test REV**;
- **Save keystore file**: your key, encrypted with a password you choose, as the
  standard JSON keystore file (Web3 Secret Storage v3, scrypt and AES) that geth,
  MetaMask and other wallets read. To use it on another browser or device, choose
  **I have a key**, pick the file and type its password. The password is checked in
  the browser; rhogov can't recover a forgotten one. A **plain-text backup** is
  there too, but it isn't encrypted. You can also show the key to paste it
  elsewhere;
- reconsider a remembered **No thanks** for background Inbox notifications. The
  Account button only restores the choice in Inbox and never opens the browser
  permission prompt by itself;
- turn on **Show me the exact rholang before I sign each action**, to see precisely
  what you're signing. Anything that moves trust, membership, voting weight or money
  is shown and waits for you. Routine housekeeping — putting your name on the
  community's list, sending a message — signs without asking, so it can happen
  quietly in the background. Two actions waiting for review at once are shown one
  after the other, and each answer applies only to its own action;
- check an action listed under **Waiting to hear about**. These are actions you
  signed that hadn't reached a block when rhogov stopped watching, even after a
  reload. rhogov won't start the same action again while one is listed, because it
  could happen twice. **Check it** asks the node about its signature, which signs
  nothing and costs nothing; once the node knows, rhogov says whether it landed or
  failed and stops listing it. **Stop waiting** drops it from the list if you've
  decided for yourself. The note is kept per network and per key, and is saved
  before anything is sent: if this browser won't store it (some private windows
  refuse site data), rhogov sends nothing and says so.

Your key **is** you. Anyone who has it can act as you, so keep backups private
and offline. If it's lost, that identity can't be recovered.

### More than one network, and a network that is reset

The same key is your identity on every network you use: the playground, the
testnet, a node of your own. What this browser remembers is kept **per chain**
(a network's address plus its first, *genesis*, block): your communities, your
name there, and the messages you collected. Moving between networks loses
nothing.

A test network can be **restarted from a new genesis**. Everything on the old
chain is gone: every community, group, vote, delegation, trust rating, censure,
decision, uncollected message, name claim and REV balance. rhogov notices (when
the page opens, and about once a minute while it's open) and says so, and offers:

- **Keep my identity**: the same key, so the same address, and your name, which
  goes on a community's list again once you join or start one and have a little
  REV (get test REV first);
- **Use a new key on this network**: a new key, or one from a keystore file, used
  on that network only. **Account** then says so, with **Use my main key here** to
  go back.

The old chain's communities stay listed under **Community → Earlier chains**,
where you can forget them. They can't be opened, because their contracts are gone.

rhogov can only notice a reset if this browser has seen the network's earlier
chain. If it last used the network before rhogov learned to tell chains apart,
a reset looks just like a wrong address: the community shows **"Couldn't read
the chain for …"**, and **Forget** it keeps your key, so your identity carries
over all the same.

## 11. What is public, and what it costs

**Public, by design, and visible to anyone:**

- who belongs to which group, and their trust levels;
- who has been invited to which group (an invitation stays published until it is accepted), and who has asked to join one;
- who rated, delegated to and censured whom;
- every ballot (that's what makes the count verifiable);
- pros, cons, endorsements and decisions of record;
- how many inbox messages someone has (not their contents, but see the note in
  [section 8](#8-inbox)).

**Costs.** Writing to the chain uses a transaction paid in REV ("phlo" is
the unit of work). Reading, browsing and seeing results do not require a
transaction fee.

**Balance needed before writing.** The node pre-charges the signed phlo
limit multiplied by the network's phlo price. That is the balance needed
up front, not necessarily the final execution fee. For councils using the combined policy/snapshot Issue/5 contract, single
Issue writes (including ordinary arguments and consent) use a 3,000,000-phlo
candidate limit. At one dust per phlo the upfront requirement is 0.03 REV.
Policy-only or snapshot-only Issue/5 contracts retain their 2,000,000-phlo
limit (0.02 REV at the same price); legacy consent writes retain 2M.
Older non-consent Issue writes and ordinary Group/Inbox writes retain
1,000,000 phlo. The required balance scales with network price. Batch
operations and installation have separate limits.

The combined candidate is based on [paired native evidence](https://github.com/rhovision-org/rhogov/actions/runs/49633626813):
2M exhausted computation at the first objection after abstention; the
independent 3M diagnostic completed 45 instrumented writes including
expected contract refusals, with a maximum observed charged cost of
1,389,159 phlo. A successful charged cost is not the minimum execution
budget. The candidate still requires fresh client-budget qualification
and review. It is not a worst-case resource bound or a participation rule.
A refused or failed
transaction may still cost REV. If the balance check refuses submission,
add sufficient REV (use the faucet only on a development network that
offers one). If a signed submission has an uncertain outcome, check its
status rather than submitting it again.

**No server.** rhogov is a single web page. It talks only to the network node you
chose; there's no rhogov server, database or account.

## 12. Troubleshooting

**Help is in the menu** (bottom left; on a phone, **? Help** at the end of the bottom bar):

- **Help for you** explains the screen you're on and lists your next steps, worked
  out from where you are. For example: finish setup; your balance is too low to act;
  your name isn't claimed in the community yet; a vote needs your ballot; you joined
  after a vote opened; messages are waiting; or you're in no group yet. Each step has a
  link that takes you there.
- **User guide** is this page, and **About rhogov** is the project's README.
- **Report a problem** opens a GitHub issue for you to check and submit. It comes
  filled in with your rhogov version, network, community, address, balance, what Help
  suggested, and your recent errors. Your key is never included, and you see exactly
  what's sent before anything leaves the page.

| What you see | What to do |
|---|---|
| **"Couldn't read the chain for …"** | The card says which community and network. If the network **isn't answering**, press **Retry**, or **Change network address** if it moved (rhogov checks the community's contracts answer at the new address before switching). If the network answers but is **refusing reads because it is at capacity or under resource pressure**, rhogov retries the read twice with a short delay; if it is still busy, wait a moment and press **Retry**; the contracts are not gone, and the card does not offer **Change network address** or **Forget** while the node is in that state. If the network answers but the **contracts don't** (a test network that was reset loses everything), **Forget** it or **Join or start another community**. When the network was restarted from a new genesis, rhogov usually says so first: see [More than one network, and a network that is reset](#more-than-one-network-and-a-network-that-is-reset). Your other communities are one click away on the same card. |
| **"This invite link is damaged"** | Part of the link was lost, usually cut off or wrapped when pasted. Ask for a fresh link sent as one unbroken line. The page also lets you enter the community's contract addresses by hand, or start your own. |
| **"Can't reach it"** when choosing a network | Check the address. A local node needs `--api-host`. A page opened over `https://` can only reach `http://` nodes on your own computer. |
| **"Waiting for a block…"** for a long time | A card in the middle of the screen shows each action in progress, with how long it has waited; you can keep using the app meanwhile. The network is busy or idle. It usually finishes within a minute; rhogov keeps checking for up to 15. **Don't repeat the action while it waits**: it could happen twice (pressing the same button again just points you at the card). |
| **"The node hasn't confirmed finality for this deploy yet"** | Keep the saved action. Account lists it under **Waiting to hear about** after reload. Use **Check it** to follow the same signature. For a community install, **Look for “name”** resumes the original install. |
| **"The node didn't confirm it…"** | A dropped or ambiguous reply leaves the result unknown. The app checks for the original deploy for two minutes and keeps its receipt if finality is still unknown. |
| **"The deploy finalized with an error"** | The inclusion block finalized and the action failed. A failed deploy still costs its fee. |
| **"Couldn't finish: …"** | The card stays until you close it, and says what went wrong and what to do. You can drag either card out of the way; double-click puts it back in the middle. |
| **A balance of 0**, **Start community** greyed out, or "Not enough REV" | On the playground or testnet, press **Get test REV** on Account (on the testnet, [r-wallet](https://rhowallet.org)'s faucet works too). Elsewhere, ask someone to send you REV. |
| **"This group is invite-only…"** | Ask one of its admins to invite you, by your name or your address from Account. |
| **"No one in your communities is called …"** | Check the spelling (capitals count), or ask for their REV address and paste that instead. People are found by name across all the communities you've joined on that network, once they have a name. |
| **"This vote isn't open to you"** | You joined after the vote opened. Ask whoever opened it to add you. |
| **"No name yet"** | That person hasn't set a name, or hasn't had the REV for the one small deploy it takes; their name appears once they do. Every person's address is one click away with the ⧉ copy button beside their name. |
| **"Jim (unclaimed)"** or **"Jim (2)"** | Someone else claimed that name in this community. *(unclaimed)* marks a name only typed when joining a group; *(2)* marks a second claim made at the same moment. |
| **"“Name” is taken"** | Someone else in this community already uses that name. Choose another on **Account**. |
| **"This network was reset"** | The network now runs a new chain, and nothing from before is on it. Choose **Keep my identity** (or a new key for that network), then join or start a community again. See [More than one network, and a network that is reset](#more-than-one-network-and-a-network-that-is-reset). |
| **"A new version of rhogov is available"** | A newer rhogov was published while your page was open. Press **Reload** (nothing you've done is lost), or **Later**. The version you're running is shown at the bottom of the menu. |
| **"This browser isn't saving rhogov's data"** | The browser's storage for this site is full or switched off, so a reload would lose your key and communities. Save your key as a keystore file on **Account** straight away, then free storage for the site in the browser's settings. The allowance is shared with every app published at the same address (quantum-os sits beside rhogov), so their data counts too. While a backup store is available rhogov keeps your data there instead, Help says so, and nothing is lost. |
| **"This is a keystore file (your key), not an inbox archive"** | **Import archive** on the Inbox takes saved messages. A key goes in on the welcome screen: on **Account** choose **Remove from this browser**, then **I have a key** and give it the keystore file. |
| **Something looks out of date** | rhogov re-reads every 15 seconds; your own actions show up straight away. Reloading the page also works. |

## 13. Glossary

- **Address**: your public identifier on the network (starts with `1111`), safe to
  share.
- **Key**: the secret that signs your actions. Never share it.
- **REV / phlo**: the network's currency, and the unit that measures how much
  work an action takes.
- **Community**: everyone using one set of governance contracts.
- **Group**: people who vote together.
- **Delegate**: the person who carries your vote when you don't vote.
- **Trust level**: 0–5; a vote counts for 1 + the voter's level.
- **Censure**: a vote of no confidence in someone's trust. The button says **Dispute their trust**; the
  name the contract uses is censure.
- **Council**: a body that decides across several stakeholder groups.
- **Stakeholder group**: one kind of participant in a council, with its own
  members, trust and delegation.
- **Voting power**: how much a stakeholder group's view counts, set by the median
  of everyone's estimates.
- **Facilitator**: whoever runs a council's decisions through their phases.
- **Decision of record**: the outcome, rationale, action items and dissent, saved
  on chain.

### Council reasoned consent (Issue/5)

A facilitator can select reasoned consent instead of approval before any approval ballot or guest enrollment. The proposal is fixed for a 1–100 block objection window (maximum 128 eligible signers). Ordinary approval writes, guest enrollment and roll replacement remain refused during consent. Existing installations retain their contract; new installations use Issue/5 and Group/5.

The compatibility default is a frozen electorate and final objections. On the policy-capable contract, open **Optional consent policy** before starting to select an append-only open electorate or allow repeat objections. The chosen versioned policy is recorded on chain and cannot change mid-round. In an open round only the issue opener can admit an additional signer before the deadline. The opening electorate remains intact; additions identify the admitting signer, address, sequence and block height. Admission is an issue-level permission, not an authenticated proof of current group membership. No existing signer, response or standing objection is removed.

An eligible participant may abstain or raise a reasoned objection, then personally resolve it with a reason or withdraw it. An abstention may be followed by an objection. When repeat objections are explicitly enabled, a resolved or withdrawn objection may be followed by a new one; a standing objection cannot be overwritten. All response history remains visible. There is no participation threshold: even zero responses can yield **safe enough to try**. The distinct respondent and effective electorate counts are recorded at closure. Any signer can record closure after the deadline. Neither silence nor abstention is an affirmative vote, and neither outcome creates a personal commitment. The separate matching arguments board is snapshotted at start, with its native digest and public argument count. Discussion stays open by default; explicitly check **Lock the arguments board until the consent outcome is recorded** to lock it atomically. Locking requires a matching group, the same opener, an open board and no active sealed round. An absent or incompatible board does not produce a false empty snapshot; an explicit lock request is refused if it cannot be applied. Late public arguments are marked separately. Any signer can finish after the deadline and release the matching lock; the recorded opening snapshot never changes. The UI checks the combined capability before sending open-roll or repeat-objection choices with the lock policy. No unsupported selection silently falls back. A revised proposal requires a new issue.
