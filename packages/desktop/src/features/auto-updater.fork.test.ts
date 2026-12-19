import { describe, expect, it, vi } from "vitest";

const { checkForUpdates } = vi.hoisted(() => ({ checkForUpdates: vi.fn() }));

vi.mock("electron", () => ({
  app: { getPath: vi.fn(), isPackaged: true },
  autoUpdater: undefined,
  BrowserWindow: { getAllWindows: () => [] },
}));

vi.mock("../settings/desktop-settings-electron.js", () => ({
  getDesktopSettingsStore: () => ({
    get: async () => ({ releaseChannel: "stable", updates: { mode: "automatic" } }),
  }),
}));

vi.mock("electron-updater", () => ({
  autoUpdater: { checkForUpdates, on: vi.fn(), removeListener: vi.fn(), setFeedURL: vi.fn() },
}));

import { checkForAppUpdate, downloadAndInstallUpdate } from "./auto-updater";

describe("the fork's packaged app", () => {
  it("never asks upstream's release feed for an update", async () => {
    const result = await checkForAppUpdate({
      currentVersion: "1.2.3",
      releaseChannel: "stable",
      intent: "manual",
    });

    expect(result.hasUpdate).toBe(false);
    expect(checkForUpdates).not.toHaveBeenCalled();
  });

  it("does not install an update", async () => {
    const result = await downloadAndInstallUpdate({
      currentVersion: "1.2.3",
      releaseChannel: "stable",
    });

    expect(result.installed).toBe(false);
    expect(checkForUpdates).not.toHaveBeenCalled();
  });
});
