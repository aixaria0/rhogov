// User-selected, digest-checked archive input. Does not fetch or mutate storage.
import { resolveCharter } from "../chain/charter-policy.js";

export const MAX_CHARTER_ARCHIVE_BYTES = 5 * 1024 * 1024;
export type CharterArchiveInput =
  | { kind: "browser" }
  | { kind: "paste"; text: string }
  | { kind: "file"; file: Pick<File, "size" | "arrayBuffer"> };

const LOCATOR = /^urn:sha256:[a-f0-9]{64}$/;

function oneReadOnlyEntry(locator: string, raw: string): Storage {
  const refuse = () => { throw new Error("Local charter input is read-only"); };
  return {
    length: 1,
    key: n => n === 0 ? locator : null,
    getItem: key => key === locator ? raw : null,
    clear: refuse, removeItem: refuse, setItem: refuse,
  };
}

function v2Document(value: unknown): object {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (value as { schema?: unknown }).schema !== "success-charter/2" ||
      (value as { version?: unknown }).version !== 2) {
    throw new Error("The archive is not a signed V2 charter document.");
  }
  return value;
}

export async function readSelectedCharterArchive(
  locator: string,
  input: CharterArchiveInput,
  readBrowserArchive: (locator: string) => unknown = resolveCharter,
): Promise<unknown> {
  if (typeof locator !== "string" || !LOCATOR.test(locator)) {
    throw new Error("The charter reference has no valid signed archive fingerprint.");
  }
  if (input.kind === "browser") {
    try {
      return v2Document(readBrowserArchive(locator));
    } catch {
      throw new Error("This browser has no matching signed archive. Paste or choose the exact archive instead.");
    }
  }

  let raw: string;
  if (input.kind === "file") {
    if (input.file.size < 1 || input.file.size > MAX_CHARTER_ARCHIVE_BYTES) {
      throw new Error("The signed archive file must be nonempty and at most 5 MiB.");
    }
    try {
      const bytes = await input.file.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > MAX_CHARTER_ARCHIVE_BYTES) throw new Error();
      // Preserve any BOM so the canonical bytes check rejects it rather than silently stripping it.
      raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new Error("The signed archive file could not be read as valid UTF-8.");
    }
  } else {
    raw = input.text;
  }

  if (!raw.length || raw.length > MAX_CHARTER_ARCHIVE_BYTES ||
      new TextEncoder().encode(raw).length > MAX_CHARTER_ARCHIVE_BYTES) {
    throw new Error("The signed archive must be nonempty and at most 5 MiB.");
  }
  try {
    // Same canonical UTF-8 SHA-256 locator check as the browser archive path.
    return v2Document(resolveCharter(locator, oneReadOnlyEntry(locator, raw)));
  } catch {
    // A chosen input must never silently fall back to a browser archive.
    throw new Error("The selected bytes are not the canonical signed archive for this proposal.");
  }
}
