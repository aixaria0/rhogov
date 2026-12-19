import { spawnSync } from "node:child_process";

const missing = [
  "RHOGOV_RELEASE_CANDIDATE", "RHOGOV_RNODE_BINARY", "RHOGOV_APP_URL", "RHOGOV_NODE",
].filter(name => !process.env[name]);
if (missing.length) {
  console.error(`Set the release acceptance inputs before running: ${missing.join(", ")}`);
  process.exit(2);
}
const result = spawnSync(process.execPath, [
  "node_modules/@playwright/test/cli.js", "test", "release-candidate.spec.ts",
  "--timeout=180000",
], { stdio: "inherit" });
if (result.error) {
  console.error(result.error.message);
  process.exit(2);
}
process.exit(result.status ?? 2);
