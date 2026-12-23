// Plaion fork: collects the two programs the computer-control plugin runs, Apple Silicon only.
import { chmodSync, copyFileSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const out = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "bin",
  "computer-control",
);
const folderOf = (name) => path.dirname(require.resolve(`${name}/package.json`));

const browser = folderOf("@agent-browser/cli-darwin-arm64");
const desktop = path.join(folderOf("agent-desktop"), "bin");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [from, to] of [
  [path.join(browser, "bin", "agent-browser"), "agent-browser"],
  [path.join(desktop, "agent-desktop-darwin-arm64"), "agent-desktop"],
  // agent-desktop looks for its clipboard helper under this name, next to itself.
  [path.join(desktop, "agent-desktop-macos-helper-darwin-arm64"), "agent-desktop-macos-helper"],
]) {
  copyFileSync(from, path.join(out, to));
  chmodSync(path.join(out, to), 0o755);
}
copyFileSync(path.join(folderOf("agent-browser"), "LICENSE"), path.join(out, "LICENSE"));
console.log(`Collected agent-browser and agent-desktop in ${out}`);
