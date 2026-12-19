import { expect } from "@playwright/test";
import { buildSettingsHostSectionRoute } from "@/utils/host-routes";
import { test } from "../support/fixtures";
import { openSettings } from "../support/helpers/app";
import {
  captureConnectionsScreenshots,
  openConnectionsSettings,
  stripConnectionsFeature,
} from "../support/helpers/connections";
import { openSettingsHost, seedSavedSettingsHosts } from "../support/helpers/settings";

test.describe("Connections settings", () => {
  // Reaches WhatsApp's servers for a real code, so it runs only when asked to.
  test("Link shows a code to scan and Cancel puts it back", async ({ page }) => {
    test.skip(process.env.PLAION_WHATSAPP_LIVE !== "1", "needs WhatsApp's servers");
    await openConnectionsSettings(page);

    await page.getByTestId("connection-whatsapp-link").click();
    await expect(page.getByTestId("connection-whatsapp-qr")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("connection-whatsapp-status")).toHaveText("Linking...");
    await captureConnectionsScreenshots(page, "desktop-connections-linking");

    await page.getByTestId("connection-whatsapp-unlink").click();
    await expect(page.getByTestId("connection-whatsapp-status")).toHaveText("Not linked");
    await expect(page.getByTestId("connection-whatsapp-qr")).toHaveCount(0);
  });

  test("lists WhatsApp as not linked, with a Link button", async ({ page }) => {
    await openConnectionsSettings(page);

    const whatsapp = page.getByTestId("connection-whatsapp");
    await expect(whatsapp).toContainText("WhatsApp");
    await expect(page.getByTestId("connection-whatsapp-status")).toHaveText("Not linked");
    await expect(page.getByTestId("connection-whatsapp-link")).toBeVisible();
    await captureConnectionsScreenshots(page, "desktop-connections");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("connection-whatsapp-status")).toHaveText("Not linked");
    await captureConnectionsScreenshots(page, "compact-connections");
  });

  test("hides Connections for a host without the feature", async ({ page, outdatedDaemon }) => {
    await stripConnectionsFeature(page, outdatedDaemon.endpoint);
    await seedSavedSettingsHosts(page, [outdatedDaemon]);
    await page.reload();
    await openSettings(page);
    await openSettingsHost(page, outdatedDaemon.serverId);

    const sidebar = page.getByTestId("settings-sidebar");
    await expect(sidebar.getByTestId("settings-host-section-daemon")).toBeVisible();
    await expect(sidebar.getByTestId("settings-host-section-plaion-connections")).toHaveCount(0);

    await page.evaluate(() => {
      const nonce = localStorage.getItem("@paseo:e2e-seed-nonce");
      if (nonce) localStorage.setItem("@paseo:e2e-disable-default-seed-once", nonce);
    });
    await page.goto(buildSettingsHostSectionRoute(outdatedDaemon.serverId, "plaion-connections"));
    await expect(page.getByTestId("connections-unavailable")).toHaveText(
      "Update this host to use connections",
    );
  });
});
