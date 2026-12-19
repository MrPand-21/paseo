// Runs the packaged-app smoke test against the fork's local build.
// It differs from upstream's run in two ways a local build cannot meet: the app's executable is
// not named Paseo, and an ad-hoc signature has no hardened runtime to assert.
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");

const smokePath = path.join(__dirname, "..", "e2e", "packaged-app-smoke.js");
const appPath = path.resolve(
  process.argv[2] ?? path.join(__dirname, "..", "release-fork", "mac-arm64", "Plaion.app"),
);

function replaceOnce(source, needle, replacement) {
  if (source.split(needle).length !== 2) {
    throw new Error(`Expected exactly one "${needle.trim()}" in ${smokePath}`);
  }
  return source.replace(needle, replacement);
}

let source = fs.readFileSync(smokePath, "utf8");
source = replaceOnce(
  source,
  'const EXECUTABLE_NAME = "Paseo";',
  `const EXECUTABLE_NAME = ${JSON.stringify(path.basename(appPath, ".app"))};`,
);
source = replaceOnce(source, "  assertDarwinSigningAndLibraryValidation(appPath);\n", "");

const smoke = new Module(smokePath, null);
smoke.filename = smokePath;
smoke.paths = Module._nodeModulePaths(path.dirname(smokePath));
smoke._compile(source, smokePath);

smoke.exports.smokePackagedDesktopApp({ appPath }).then(
  () => process.exit(0),
  (error) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : error}\n`);
    process.exit(1);
  },
);
