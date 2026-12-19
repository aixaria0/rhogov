import { DeployFailed, type RhoValue, type Tick, type RNode } from "./node";

export interface InstalledCommunity { inbox: string; group: string; issue: string }
type InitialRefs = Pick<InstalledCommunity, "inbox" | "group">;
export interface InstallJournal {
  version: 1;
  first?: string;
  initial?: InitialRefs;
  second?: string;
}
type InstallNode = Pick<RNode, "deploy" | "outcome">;
const registered = (x: unknown): x is string => typeof x === "string" && /^rho:id:[a-z0-9]+$/.test(x);
const signature = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]+$/i.test(x);

export function validInstallJournal(j: unknown): j is InstallJournal {
  if (!j || typeof j !== "object") return false;
  const v = j as InstallJournal;
  return v.version === 1 &&
    (v.first === undefined || signature(v.first)) &&
    (v.initial === undefined || (!!v.first && !!v.initial && registered(v.initial.inbox) && registered(v.initial.group))) &&
    (v.second === undefined || (!!v.initial && signature(v.second) && v.first !== v.second));
}

function refs<K extends keyof InstalledCommunity>(values: RhoValue[], names: K[]): Pick<InstalledCommunity, K> {
  const found = new Map<string, string>();
  const visit = (x: RhoValue) => {
    if (!Array.isArray(x)) return;
    if (x[0] === "installed" && typeof x[1] === "string" && registered(x[2])) {
      const name = x[1].toLowerCase();
      if (found.has(name)) throw new Error(`The install reported duplicate ${name} contracts.`);
      found.set(name, x[2]);
    } else x.forEach(visit);
  };
  values.forEach(visit);
  const missing = names.filter(name => !found.has(name));
  if (missing.length) throw new Error(`The install landed but did not report: ${missing.join(", ")}.`);
  return Object.fromEntries(names.map(name => [name, found.get(name)!])) as Pick<InstalledCommunity, K>;
}

export async function installCommunity(node: InstallNode, key: string, onTick: Tick | undefined, opts: {
  resume?: string;
  journal?: InstallJournal;
  save?: (journal: InstallJournal) => void;
  gate: (term: string, onTick?: Tick) => Promise<void>;
  terms: readonly [string, string];
}): Promise<InstalledCommunity> {
  if (opts.resume) {
    if (!signature(opts.resume) || opts.journal) throw new Error("Invalid legacy install receipt.");
    onTick?.("Looking for the community you started earlier…");
    return refs(await node.outcome(opts.resume, { onTick }), ["inbox", "group", "issue"]);
  }

  let journal: InstallJournal = opts.journal ?? { version: 1 };
  if (!validInstallJournal(journal)) throw new Error("Invalid community install progress.");
  // Validate both programs before stage 1 can change anything.
  for (const term of opts.terms) {
    if (new TextEncoder().encode(term).length > 64 * 1024) throw new Error("The community install step exceeds the node's 64 KiB limit.");
  }
  const save = (next: InstallJournal) => {
    opts.save?.(next); // A storage error must abort before POST.
    journal = next;
  };
  const step = async (field: "first" | "second", term: string) => {
    const recorded = journal[field];
    try {
      if (recorded) return await node.outcome(recorded, { onTick });
      await opts.gate(term, onTick);
      const tick: Tick = (message) => onTick?.(message);
      tick.signed = (sig) => {
        save({ ...journal, [field]: sig });
        onTick?.signed?.(sig);
      };
      return await node.deploy(term, key, { phloLimit: 2_000_000, onTick: tick });
    } catch (error) {
      // Only a finalized execution failure proves that this stage did not install.
      // Ambiguous transport outcomes retain the signature and never cause a resend.
      if (error instanceof DeployFailed && journal[field]) {
        save(field === "first" ? { version: 1 } : { ...journal, second: undefined });
      }
      throw error;
    }
  };

  if (!journal.initial) {
    onTick?.("Step 1 of 2: installing Inbox and Group…");
    const initial = refs(await step("first", opts.terms[0]), ["inbox", "group"]);
    save({ ...journal, initial });
  }
  onTick?.("Step 2 of 2: installing Issue…");
  const initial = journal.initial!;
  return { ...initial, ...refs(await step("second", opts.terms[1]), ["issue"]) };
}
