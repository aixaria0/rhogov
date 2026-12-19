// setup.tsx — getting started: network, identity, community. Also the Account screen pieces.
import { GUIDE } from "./help";
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { Gov } from "../chain/gov";
import { generateKey, isValidKey, revAddressOf } from "../chain/keys";
import { decryptKeystore, looksLikeKeystore } from "../chain/keystore";
import { nameError } from "../chain/people";
import { DeployFailed, DeployRefused, RNode, type NodeStatus } from "../chain/node";
import {
  NETWORKS, R_WALLET, acceptChain, active, addCommunity, communities, displayName, earlier, nodeBase, knownGenesis, keyName, myAddr, parseInvite, secretKey, setKey,
  setSetupNode, setupNode,
} from "../state";
import { Copy, Info, Spinner, act, go, notify, short } from "./kit";
import { REFUSED, ReceiptRefused } from "./pending-writes";

export { setupNode, setSetupNode };

export function useNodeStatus(url: string) {
  const [s, setS] = useState<{ status?: NodeStatus; error?: string; loading: boolean }>({ loading: true });
  useEffect(() => {
    let live = true;
    setS({ loading: true });
    new RNode(url).status().then((status) => live && setS({ status, loading: false }), (e) => live && setS({ error: e.message, loading: false }));
    return () => { live = false; };
  }, [url]);
  return s;
}

/** The one install deploy reserves 2,000,000 phlo at price 1 = 2,000,000 dust (0.02 REV). */
const INSTALL_NEEDS = 2_000_000;

export const rev = (dust: number | null | undefined) => (dust == null ? "—" : `${(dust / 1e8).toLocaleString(undefined, { maximumFractionDigits: 4 })} REV`);

/**
 * What rhogov is for, in one sentence. Home and the welcome screen both open with
 * it: the welcome screen is mounted once and never again, so a purpose stated only
 * there is stated to nobody after the first minute (CS-001). One source, so the
 * wording is fixed in one place.
 */
export const PURPOSE = "Decide things together on Rholo: groups, delegated voting and trust — all on chain, with no administrator in the middle. Your key never leaves this browser, and it signs everything you do.";

// --- network --------------------------------------------------------------------

export function NetworkPicker({ value, onChange }: { value: string; onChange: (u: string) => void }) {
  const preset = NETWORKS.find((n) => n.url === value);
  const [custom, setCustom] = useState(preset ? "" : value);
  // Choosing "Another node" before typing an address keeps it chosen: otherwise
  // any re-render (a status or chain read finishing) would undo the click.
  const [other, setOther] = useState(!preset);
  const s = useNodeStatus(value);
  return (
    <div class="stack">
      {NETWORKS.map((n) => (
        <label class={`choice ${!other && value === n.url ? "on" : ""}`}>
          <input type="radio" name="net" checked={!other && value === n.url} onChange={() => { setOther(false); onChange(n.url); }} />
          <div><b>{n.label}</b> <span class="mono muted">{n.url}</span><div class="muted small">{n.note}</div></div>
        </label>
      ))}
      <label class={`choice ${other ? "on" : ""}`}>
        <input type="radio" name="net" checked={other} onChange={() => { setOther(true); if (custom) onChange(custom); }} />
        <div class="grow">
          <b>Another node</b>
          <div class="row" style={{ marginTop: ".3rem" }}>
            <input class="grow" placeholder="https://your-node:40403" value={custom} onInput={(e) => setCustom((e.target as HTMLInputElement).value)} />
            <button class="small" onClick={() => { if (/^https?:\/\//.test(custom)) { setOther(true); onChange(custom.trim()); } }}>Use</button>
          </div>
        </div>
      </label>
      <div class="small">
        {s.loading ? <span><Spinner /> Checking {value}…</span>
          : s.error ? <span class="badge danger">Can't reach it</span>
          : <span class="row"><span class="badge accent">Connected</span><span class="muted">shard {s.status?.shardId} · block {s.status?.latestBlockNumber} · rnode {s.status?.version?.node}{s.status?.devMode ? " · dev mode" : ""}</span></span>}
        {s.error && <div class="muted small" style={{ marginTop: ".3rem" }}>{s.error}. If it's a local node, start it with <span class="mono">--api-host 127.0.0.1</span>; a page served over https can only reach http on localhost.</div>}
      </div>
    </div>
  );
}

// --- identity -------------------------------------------------------------------

export function IdentityForm({ onDone, here }: { onDone?: () => void; here?: boolean }) {
  const [mode, setMode] = useState<"new" | "import">("new");
  const [name, setName] = useState(here ? "" : displayName.value);
  const [imp, setImp] = useState("");
  const [fresh] = useState(generateKey);
  // A keystore file (chosen, or its JSON pasted) opens with its password into `imp`.
  const [store, setStore] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [opening, setOpening] = useState(false);
  const [storeErr, setStoreErr] = useState("");
  const pick = async (f: File | undefined) => { if (f) { setStore(await f.text()); setImp(""); setStoreErr(""); } };
  const unlock = async () => {
    if (!store || opening) return;
    setOpening(true); setStoreErr("");
    try { setImp(await decryptKeystore(store, pw)); setStore(null); setPw(""); }
    catch (e) { setStoreErr(String((e as Error)?.message ?? e)); }
    setOpening(false);
  };
  // An existing key brings its own name: look it up as soon as the key is valid.
  const [found, setFound] = useState<{ key: string; name: string | null } | null>(null);
  const impKey = imp.trim().replace(/^0x/, "");
  useEffect(() => {
    if (mode !== "import" || !isValidKey(impKey)) { setFound(null); return; }
    let live = true;
    keyName(setupNode.value, revAddressOf(impKey)).then((n) => { if (live) setFound({ key: impKey, name: n }); });
    return () => { live = false; };
  }, [mode, impKey]);
  const keysName = mode === "import" && found?.key === impKey ? found.name : null;
  const looking = mode === "import" && isValidKey(impKey) && found?.key !== impKey;
  const chosen = keysName ?? name.trim();
  const valid = mode === "new" || isValidKey(impKey);
  const bad = keysName ? "" : nameError(name);
  const save = () => {
    if (!valid || looking || bad) return;
    setKey(mode === "new" ? fresh : impKey, chosen, { here });
    onDone?.();
  };
  return (
    <div class="stack">
      {keysName ? (
        <div class="callout small">This key is <b>{keysName}</b>. That name comes with it; you can change it later on <b>Account</b>.</div>
      ) : (
        <label class="field">Your name
          <span class="hint">{mode === "import" ? "If this key already has a name, it keeps that name." : "What others call you."} Unique in each community; capitals count; it can't start with a number.</span>
          <input value={name} placeholder="e.g. Ada" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          {name.trim() && bad && <span class="badge danger">{bad}</span>}
        </label>
      )}
      <div class="seg" role="tablist">
        <button class={mode === "new" ? "on" : ""} onClick={() => setMode("new")}>Create a new key</button>
        <button class={mode === "import" ? "on" : ""} onClick={() => setMode("import")}>I have a key</button>
      </div>
      {mode === "new" ? (
        <div class="card soft small">
          A new key was made in this browser. Your address will be <span class="mono">{short(revAddressOf(fresh))}</span>.
          It never leaves this device; you can back it up from <b>Account</b> afterwards.
        </div>
      ) : store ? (
        <div class="stack">
          <label class="field">Keystore password
            <span class="hint">The password this keystore file was saved with. It's checked here, in this browser.</span>
            <input type="password" autocomplete="current-password" value={pw} onInput={(e) => setPw((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === "Enter" && unlock()} />
          </label>
          {storeErr && <span class="badge danger">{storeErr}</span>}
          <div class="row"><button disabled={!pw || opening} onClick={unlock}>{opening ? "Opening…" : "Open keystore"}</button>
            <button class="ghost small" onClick={() => { setStore(null); setPw(""); setStoreErr(""); }}>Use a different key</button></div>
        </div>
      ) : (
        <div class="stack">
          <label class="field">Private key (64 hex characters)
            <span class="hint">From r-wallet, quantum-os <span class="mono">/rholang key show</span>, or another rhogov browser.</span>
            <input class="mono" value={imp} onInput={(e) => { const v = (e.target as HTMLInputElement).value; if (looksLikeKeystore(v)) { setStore(v); setImp(""); } else setImp(v); }} placeholder="0b60b3ff…" autocomplete="off" />
            {imp && !isValidKey(impKey) && <span class="badge danger">That isn't a valid secp256k1 key</span>}
            {isValidKey(impKey) && <span class="muted small">Address: <span class="mono">{revAddressOf(impKey)}</span></span>}
          </label>
          <label class="field">Or a keystore file
            <span class="hint">A password-protected <span class="mono">UTC--….json</span> file, saved from rhogov's Account page, geth or another Ethereum wallet.</span>
            <input type="file" accept=".json,application/json" onChange={(e) => pick((e.target as HTMLInputElement).files?.[0])} />
          </label>
        </div>
      )}
      <div><button class="primary" disabled={!valid || looking || !!bad} onClick={save}>{looking ? "Looking up this key…" : "Continue"}</button></div>
    </div>
  );
}

/**
 * One refresh signal for every balance on screen. The setup page shows the same
 * balance twice (the identity step and the community form, which needs it to
 * enable "Start community"), so a faucet request in one must refresh both.
 */
const balanceTick = signal(0);
const refreshBalances = () => { balanceTick.value++; };

export function Balance({ node, addr, onBalance }: { node: string; addr: string; onBalance?: (b: number | null) => void }) {
  const [bal, setBal] = useState<number | null | undefined>(undefined);
  const tick = balanceTick.value;
  const st = useNodeStatus(node);
  useEffect(() => {
    new RNode(node).balance(addr).then((b) => { setBal(b); onBalance?.(b); }, () => { setBal(null); onBalance?.(null); });
  }, [node, addr, tick]);
  const faucet = async () => {
    try {
      await new RNode(node).faucet(addr);
      notify("Test REV requested", "It arrives with the next block — usually a few seconds.");
      // Re-read until it shows up, rather than once and hoping; a slow block can take a minute.
      for (const ms of [3000, 6000, 10000, 16000, 25000, 40000, 60000, 90000]) setTimeout(refreshBalances, ms);
    } catch (e) { notify("Faucet unavailable", (e as Error).message, "error"); }
  };
  return (
    <span class="row">
      <b>{bal === undefined ? <Spinner /> : rev(bal)}</b>
      <button class="ghost small" onClick={refreshBalances}>Refresh</button>
      {st.status?.devMode && <button class="small" onClick={faucet}>Get test REV</button>}
      {st.status && !st.status.devMode && (
        <span class="small">This node has no faucet. On the Rholo testnet, <a href={R_WALLET} target="_blank" rel="noopener">r-wallet</a>'s faucet can fund <button class="ghost small" onClick={() => navigator.clipboard?.writeText(addr)}>your address ⧉</button>; elsewhere, ask someone to send you REV.</span>
      )}
      {bal === 0 && <span class="muted small">Every action costs a small fee, paid in REV.</span>}
    </span>
  );
}

// --- community ----------------------------------------------------------------

type PendingInstall = { sig: string; name: string; genesis?: string };

const acceptedGenesis = (node: string) => knownGenesis.value[nodeBase(node)];
const legacyPendingKey = (node: string, addr: string | null) => `rhogov:pending-install:${node}:${addr}`;
export const pendingInstallKey = (node: string, addr: string | null) => {
  const genesis = acceptedGenesis(node);
  return genesis ? `rhogov:pending-install:${nodeBase(node)}#${genesis}:${addr}` : legacyPendingKey(node, addr);
};

/** Recover a receipt scoped to the accepted genesis. Keep older URL-only receipts without trusting their chain. */
export function readPendingInstall(node: string, addr: string | null): PendingInstall | null {
  const genesis = acceptedGenesis(node), key = pendingInstallKey(node, addr);
  const scoped = genesis ? localStorage.getItem(key) : null;
  const raw = scoped ?? localStorage.getItem(legacyPendingKey(node, addr));
  if (raw === null) return null;
  const record = JSON.parse(raw);
  if (!record || typeof record.sig !== "string" || !record.sig || typeof record.name !== "string") {
    throw new ReceiptRefused(REFUSED);
  }
  return { sig: record.sig, name: record.name, genesis: scoped !== null ? record.genesis ?? genesis : undefined };
}

function installReminder(node: string, addr: string | null) {
  try { return { pending: readPendingInstall(node, addr), unreadable: false }; }
  catch { return { pending: null, unreadable: true }; }
}

export function CommunityForm({ node }: { node: string }) {
  const [tab, setTab] = useState<"join" | "start">("join");
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [bal, setBal] = useState<number | null | undefined>(undefined);
  const invite = parseInvite(link);
  const join = () => { if (invite) { addCommunity(invite); go("/"); } };
  const addr = myAddr.value;
  const pendingKey = pendingInstallKey(node, addr);
  const [reminder, setReminder] = useState(() => installReminder(node, addr));
  const { pending, unreadable } = reminder;
  useEffect(() => { setReminder(installReminder(node, addr)); }, [node, addr, pendingKey]);
  const remember = (record: PendingInstall | null) => {
    try {
      if (record) {
        const text = JSON.stringify(record);
        localStorage.setItem(pendingKey, text);
        if (localStorage.getItem(pendingKey) !== text) throw new ReceiptRefused(REFUSED);
      } else {
        localStorage.removeItem(pendingKey);
        localStorage.removeItem(legacyPendingKey(node, addr));
      }
    } catch { throw new ReceiptRefused(REFUSED); }
    setReminder({ pending: record, unreadable: false });
  };
  const start = async () => {
    const key = secretKey.value;
    const saved = installReminder(node, addr);
    const original = saved.pending;
    const cname = (original?.name ?? name).trim();
    if (!key || !cname) return;
    if (saved.unreadable || (original && (!original.genesis || original.genesis !== acceptedGenesis(node)))) {
      notify("Community install needs its saved chain", "Check the saved install on its original network before sending another one.", "error");
      return;
    }
    const genesis = original?.genesis ?? acceptedGenesis(node);
    if (!genesis) {
      notify("Chain identity is still unknown", "Wait for the network's genesis to be read before signing.", "error");
      return;
    }
    setBusy(true);
    try {
      const uris = await act("Starting your community", async (t) => {
        try {
          return await Gov.install(node, key, t, {
            resume: original?.sig, genesis,
            onSubmitted: (sig, originalGenesis) => remember({ sig, name: cname, genesis: originalGenesis }),
          });
        } catch (e) {
          if (e instanceof DeployFailed || e instanceof DeployRefused) remember(null);
          throw e;
        }
      }, { risk: "irreversible", key: `install:${node}:${addr}`, done: "Three contracts installed: Inbox, Group, Issue.", receipt: false });
      if (uris) {
        addCommunity({ name: cname, node, chain: genesis, ...uris });
        remember(null);
        go("/groups");
      }
    } finally { setBusy(false); }
  };
  // The button below is disabled for four different reasons and used to say none of them: a
  // person who typed a name with REV in hand saw a dead button and had to guess. Name the
  // reason, so it is answerable from the screen — which is also what makes a failing test's
  // snapshot say what went wrong instead of only that nothing could be clicked.
  const blocked = unreadable ? REFUSED
    : pending && (!pending.genesis || pending.genesis !== acceptedGenesis(node)) ? "This saved install needs its original chain before it can be checked."
    : !acceptedGenesis(node) ? "Waiting for the network’s genesis before signing."
    : !(pending?.name ?? name).trim() ? "Type a name for the community first."
    : busy ? "An install is already running — the card on screen follows it."
    : !secretKey.value ? "This browser has no key yet. Go back a step and create or bring one."
    : (!pending && bal != null && bal < INSTALL_NEEDS) ? "Not enough REV for the install's fee yet — see the note above."
    : null;
  return (
    <div class="stack">
      <div class="seg">
        <button class={tab === "join" ? "on" : ""} onClick={() => setTab("join")}>Join with an invite link</button>
        <button class={tab === "start" ? "on" : ""} onClick={() => setTab("start")}>Start a new community</button>
      </div>
      {tab === "join" ? (
        <>
          <label class="field">Invite link
            <span class="hint">Someone in the community can copy it from <b>Settings → Invite people</b>.</span>
            <textarea rows={3} class="mono" value={link} onInput={(e) => setLink((e.target as HTMLTextAreaElement).value)} placeholder="https://…#/join?c=…" />
          </label>
          {link && !invite && <span class="badge danger">That doesn't look like a rhogov invite link</span>}
          {invite && <div class="card soft small"><b>{invite.name}</b> on <span class="mono">{invite.node}</span></div>}
          <div><button class="primary" disabled={!invite} onClick={join}>Join community</button></div>
        </>
      ) : (
        <>
          {pending && (
            <div class="callout warn small stack">
              <span>You started <b>{pending.name}</b> earlier and it hasn't confirmed yet. <b>Look for “{pending.name}”</b> checks whether it was carried, instead of installing another (which would cost again).</span>
              <span><button class="ghost small" onClick={() => { if (confirm(`Forget "${pending.name}" and install a new community? If the earlier one is carried later, you'll have paid for both.`)) {
                try { remember(null); } catch { notify("Could not clear the receipt", REFUSED, "error"); }
              } }}>Forget it and start fresh</button></span>
            </div>
          )}
          <label class="field">Community name
            <input value={name} placeholder="e.g. RChain Cooperative" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          </label>
          <p class="muted small">This deploys three governance contracts — Inbox, Group and Issue — on <span class="mono">{node}</span>, signed by your key. It takes one block and about 0.02 REV. Anyone you invite uses the same contracts.</p>
          <Info title="What gets installed, and where">
            The contracts are quantum-os's <b>rgov-core</b>. They store facts only — members, delegations, trust ratings, censures, ballots — and every write can only change the signer's own row, because your identity is derived on chain from your key. Trust levels, censure, vote weights and the tally are computed by the node's built-in <span class="mono">rho:gov:*</span> functions, so nobody (including you, the installer) controls the outcome. As installer you have no power inside any group.
          </Info>
          {myAddr.value && <div class="small">Your balance: <Balance node={node} addr={myAddr.value} onBalance={setBal} /></div>}
          {bal !== undefined && bal !== null && bal < INSTALL_NEEDS && <div class="callout warn small">Starting a community needs about {(INSTALL_NEEDS / 1e8).toFixed(2)} REV to cover the install's fee. Get test REV first, and wait a few seconds for it to arrive.</div>}
          {blocked && <p class="small muted">{blocked}</p>}
          <div><button class="primary" disabled={!!blocked} onClick={start}>{busy ? <><Spinner /> {pending ? "Looking…" : "Installing…"}</> : pending ? `Look for “${pending.name}”` : "Start community"}</button></div>
        </>
      )}
    </div>
  );
}

// --- the welcome flow --------------------------------------------------------------

export function Welcome() {
  const hasKey = !!myAddr.value;
  // Arriving with a community already chosen but no key (from an invite, or after
  // switching keys inside a community): the community answers the network and
  // the community steps. Only your name and key are asked, then you're in (#10).
  const [joining] = useState(() => (active.value && !myAddr.value ? active.value : null));
  useEffect(() => { if (joining && setupNode.value !== joining.node) setSetupNode(joining.node); }, []);
  useEffect(() => { if (joining && hasKey) go("/"); }, [hasKey]);
  const [netDone, setNetDone] = useState(hasKey || !!joining);
  const step = !netDone ? 1 : !hasKey ? 2 : 3;
  const cls = (n: number) => (step > n ? "step done" : step === n ? "step current" : "step");
  return (
    <div class="stack" style={{ maxWidth: 680 }}>
      <div>
        <h1>Welcome to rhogov</h1>
        <p class="muted">{PURPOSE}</p>
        <p class="small">New here? <a href={GUIDE} target="_blank" rel="noopener">Read the user guide</a> — five minutes.</p>
      </div>
      <div class="steps">
        <div class={cls(1)}>
          <div class="n">1</div>
          <div class="card">
            <h3>Choose a network</h3>
            {step === 1 ? (<><NetworkPicker value={setupNode.value} onChange={setSetupNode} /><div style={{ marginTop: ".8rem" }}><button class="primary" onClick={() => setNetDone(true)}>Continue</button></div></>)
              : joining ? <div class="small"><span class="mono">{joining.node}</span> <span class="muted">· from your invite to {joining.name}</span></div>
              : <div class="row between"><span class="mono small">{setupNode.value}</span><button class="ghost small" onClick={() => setNetDone(false)}>Change</button></div>}
          </div>
        </div>
        <div class={cls(2)}>
          <div class="n">2</div>
          <div class="card">
            <h3>Your identity</h3>
            {step === 2 ? <IdentityForm />
              : step > 2 ? (
                <div class="stack small">
                  <div class="row between"><span><b>{displayName.value}</b> · <span class="mono">{short(myAddr.value!)}</span> <Copy text={myAddr.value!} /></span>
                    <button class="ghost small" onClick={() => { if (confirm("Forget this key? Back it up first if it holds anything.")) setKey(null); }}>Use another</button></div>
                  <Balance node={setupNode.value} addr={myAddr.value!} />
                </div>
              ) : <p class="muted small">A key in this browser signs everything you do. No account, no email.</p>}
          </div>
        </div>
        <div class={cls(3)}>
          <div class="n">3</div>
          <div class="card">
            <h3>{joining ? `Join ${joining.name}` : "Join or start a community"}</h3>
            {joining ? <p class="muted small">You're joining <b>{joining.name}</b>; it opens as soon as you have a key.</p>
              : step === 3 ? <CommunityForm node={setupNode.value} /> : <p class="muted small">A community is one set of governance contracts that its groups share.</p>}
          </div>
        </div>
      </div>
      {active.value && <p class="small"><a href="#/">Back to {active.value.name}</a></p>}
    </div>
  );
}

// --- a network restarted from a new genesis (#89) ------------------------------------

/**
 * The node now serves a new chain. Everything on the old one is gone; what this
 * browser kept from it stays, listed as from an earlier chain. Your identity is
 * in this browser, so it can carry over: same key, same address, same name.
 */
export function ChainReset({ node }: { node: string }) {
  const [fresh, setFresh] = useState(false);
  const net = NETWORKS.find((n) => nodeBase(n.url) === node)?.label ?? node;
  const lost = earlier.value.filter((c) => nodeBase(c.node) === node);
  const left = communities.value.filter((c) => nodeBase(c.node) === node && !lost.includes(c));
  const done = async () => { setSetupNode(node); await acceptChain(node); go("/welcome"); };
  return (
    <div class="stack" style={{ maxWidth: 680 }}>
      <h1>This network was reset</h1>
      <div class="callout warn stack">
        <span><b>{net}</b> (<span class="mono">{node}</span>) now runs a new chain, started from a new genesis block. Nothing from before is on it: every community, group, vote, delegation, trust rating, censure, decision, message waiting in an inbox, and name claim is gone, and so is any REV balance.</span>
        {left.length > 0 && <span>{left.map((c) => c.name).join(", ")} {left.length > 1 ? "were" : "was"} on the old chain. This browser lists {left.length > 1 ? "them" : "it"} under <b>Community → Earlier chains</b> and still holds the messages you collected, but {left.length > 1 ? "they" : "it"} can't be opened on the new chain.</span>}
      </div>
      {!fresh ? (
        <div class="card stack">
          <h2>Your identity</h2>
          {myAddr.value ? (
            <p>Your key is in this browser, not on the chain, so it carries over: the same address, <span class="mono">{short(myAddr.value)}</span>{displayName.value ? <>, and your name <b>{displayName.value}</b>, which goes on a community's name list again once you join or start one and have a little REV</> : ""}.</p>
          ) : <p>This browser has no key yet.</p>}
          <div class="row wrap">
            {myAddr.value && <button class="primary" onClick={done}>Keep my identity</button>}
            <button onClick={() => setFresh(true)}>Use a new key on this network</button>
          </div>
          <p class="muted small">A new key here is used on this network only; your other networks keep the key they have. You can bring one from a keystore file.</p>
        </div>
      ) : (
        <div class="card stack">
          <h2>A key for this network</h2>
          <IdentityForm here onDone={done} />
          <div><button class="ghost small" onClick={() => setFresh(false)}>Back</button></div>
        </div>
      )}
    </div>
  );
}
