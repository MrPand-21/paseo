import { access } from "node:fs/promises";
import path from "node:path";

/** The link's keys, inside the auth folder. */
export const STORE_FILE = "store.sqlite";
/** Marks the older layout: one file per key, tens of thousands on a busy account. */
export const LEGACY_CREDS_FILE = "creds.json";

function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

export function hasLegacyLink(authDir: string): Promise<boolean> {
  return exists(path.join(authDir, LEGACY_CREDS_FILE));
}

/** True when this host was linked before, in either layout. */
export async function hasLink(authDir: string): Promise<boolean> {
  return (await exists(path.join(authDir, STORE_FILE))) || (await hasLegacyLink(authDir));
}
