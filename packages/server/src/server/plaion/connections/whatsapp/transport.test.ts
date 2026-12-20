import { readdir } from "node:fs/promises";
import path from "node:path";
import { useMultiFileAuthState as openFolderStore } from "baileys";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, removeTempDir } from "../../../../test-utils/temp-dir.js";
import { hasLink, STORE_FILE } from "./link-files.js";
import { openLinkStore } from "./transport.js";

describe("the WhatsApp link's key store", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await createTempDir("plaion-whatsapp-store-");
  });

  afterEach(async () => {
    await removeTempDir(dir);
  });

  it("keeps a new link in one database file and finds it again", async () => {
    expect(await hasLink(dir)).toBe(false);
    const store = await openLinkStore(dir);
    const registrationId = store.state.creds.registrationId;
    await store.saveCreds();
    store.close();

    expect(await hasLink(dir)).toBe(true);
    expect((await readdir(dir)).every((name) => name.startsWith(STORE_FILE))).toBe(true);
    const again = await openLinkStore(dir);
    expect(again.state.creds.registrationId).toBe(registrationId);
    again.close();
  });

  it("moves a link from the one-file-per-key layout without losing its keys", async () => {
    const folder = await openFolderStore(dir);
    await folder.saveCreds();
    await folder.state.keys.set({
      "lid-mapping": { "391110000000": "999", "49222333444": "888" },
    });
    expect(await hasLink(dir)).toBe(true);
    expect((await readdir(dir)).length).toBeGreaterThan(2);

    const store = await openLinkStore(dir);
    expect(store.state.creds.registrationId).toBe(folder.state.creds.registrationId);
    expect(await store.state.keys.get("lid-mapping", ["391110000000", "49222333444"])).toEqual({
      "391110000000": "999",
      "49222333444": "888",
    });
    store.close();
    expect((await readdir(dir)).every((name) => name.startsWith(STORE_FILE))).toBe(true);
    expect(await hasLink(path.join(dir))).toBe(true);
  });
});
