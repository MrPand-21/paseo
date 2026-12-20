// Plaion fork: signs a built Plaion.app with one fixed identity, replacing its ad-hoc signature.
//
// An ad-hoc build has no identity, so macOS keys every privacy answer (Documents, Full Disk
// Access) to the exact build and asks again after each one. A fixed identity lets it recognise
// the next build as the same app.
//
// Usage: node scripts/fork-resign.cjs <path to Plaion.app> "<identity>" [keychain path] [--hardened]
const path = require("node:path");
const signMacApp = require("./mac-sign.js");

const BUILD_DIR = path.resolve(__dirname, "..", "build");
const APP_ENTITLEMENTS = path.join(BUILD_DIR, "entitlements.mac.plist");
const INHERITED_ENTITLEMENTS = path.join(BUILD_DIR, "entitlements.mac.inherit.plist");

async function main() {
  const args = process.argv.slice(2);
  // A Developer ID build that Apple will notarize needs the hardened runtime.
  const hardened = args.includes("--hardened");
  const [appArg, identity, keychain] = args.filter((arg) => arg !== "--hardened");
  if (!appArg || !identity) {
    console.error(
      'Usage: node scripts/fork-resign.cjs <Plaion.app> "<identity>" [keychain] [--hardened]',
    );
    process.exit(2);
  }
  const app = path.resolve(appArg);
  await signMacApp({
    app,
    identity,
    ...(keychain ? { keychain } : {}),
    platform: "darwin",
    // The identity is named exactly by the caller, and a development identity has no
    // distribution team to validate.
    identityValidation: false,
    preAutoEntitlements: hardened,
    optionsForFile: (filePath) => ({
      hardenedRuntime: hardened,
      entitlements: path.resolve(filePath) === app ? APP_ENTITLEMENTS : INHERITED_ENTITLEMENTS,
    }),
  });
  console.log(`Signed ${app} as "${identity}"${hardened ? " with the hardened runtime" : ""}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
