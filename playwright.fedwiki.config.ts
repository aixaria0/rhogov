import { defineConfig } from "@playwright/test";
import base from "./playwright.config";
// Kept separate from scheduled live-node tests: requires a disposable wiki.
export default defineConfig({ ...base, testDir: "tests/interop", testMatch: "fedwiki.spec.ts" });
