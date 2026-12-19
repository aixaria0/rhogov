# Federated Wiki integration — document boundary

First implementation slice of [#123](https://github.com/rhovision-org/rhogov/issues/123), Gate 1. This module is deliberately independent of the node, the UI and storage.

- Import validates the standard title/story/journal structure and preserves JSON-valued plugin fields and journal actions, including unknown ones. Export preserves JSON values, not original whitespace or duplicate object keys (JSON.parse uses the last value). Story IDs use standard fedWiki id or explicit hexid.
- contentHash: lowercase SHA-256 hex of UTF-8 canonical JSON (JCS-compatible for this value domain) for {title, story, journal}. Object keys sort by UTF-16 code units; array order is preserved. Extra top-level fields are round-tripped but not authenticated by this hash.
- provenanceDigest: SHA-256 of the canonical object {schema:"rhogov-fedwiki-provenance-v1", ids, journal}. It binds claimed history and ordered item IDs; it does not establish authorship or validate journal claims.
- Input is bounded at 2 MiB, nesting at 64, with non-finite numbers, unsafe integers and invalid Unicode rejected. HTTPS source links cannot contain URL credentials or fragments. No external fetch occurs in this module.
- A changed page is a new document, never a silent update of a previously reviewed hash. Diff reports changed story IDs, order and journal.
- Issue metadata is a typed document projection, not yet persisted on chain. No changes to vendored contracts, signing, phase advancement or tallying.

## Remaining Gate 1 acceptance work

Integrate the document projection with existing issue creation/read paths, add explicit user-initiated URL/file import and export with safe rendering, define off-chain snapshot availability and compatibility for existing issues, and validate with a real unmodified fedWiki client and browser click-count test. CORS failures must be visible with a file-import fallback; no relay or secret disclosure. Establish measured >=85% coverage for the serialization/hashing/diff utilities in CI. Gate 1 is not complete until these checks pass. Ratification and on-chain latching remain Gates 2–3.
