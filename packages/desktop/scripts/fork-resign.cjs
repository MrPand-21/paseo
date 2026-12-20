// Plaion fork: signs a built Plaion.app with one fixed identity, replacing its ad-hoc signature.
//
// An ad-hoc build has no identity, so macOS keys every privacy answer (Documents, Full Disk
// Access) to the exact build and asks again after each one. A fixed identity lets it recognise
// the next build as the same app.
//
// Usage: node scripts/fork-resign.cjs <path to Plaion.app> "<identity name>" [keychain path]
const path = require("node:path");
const signMacApp = require("./mac-sign.js");

const BUILD_DIR = path.resolve(__dirname, "..", "build");
const APP_ENTITLEMENTS = path.join(BUILD_DIR, "entitlements.mac.plist");
const INHERITED_ENTITLEMENTS = path.join(BUILD_DIR, "entitlements.mac.inherit.plist");

async function main() {
  const [appArg, identity, keychain] = process.argv.slice(2);
  if (!appArg || !identity) {
    console.error('Usage: node scripts/fork-resign.cjs <Plaion.app> "<identity name>" [keychain]');
    process.exit(2);
  }
  const app = path.resolve(appArg);
  await signMacApp({
    app,
    identity,
    ...(keychain ? { keychain } : {}),
    platform: "darwin",
    // The fork's own identity is not an Apple Developer ID, so there is no team to validate.
    identityValidation: false,
    preAutoEntitlements: false,
    optionsForFile: (filePath) => ({
      // Same as the ad-hoc fork build: library validation needs a team id the fork does not have.
      hardenedRuntime: false,
      entitlements: path.resolve(filePath) === app ? APP_ENTITLEMENTS : INHERITED_ENTITLEMENTS,
    }),
  });
  console.log(`Signed ${app} as "${identity}"`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
