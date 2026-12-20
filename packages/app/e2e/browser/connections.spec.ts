import { expect } from "@playwright/test";
import { buildSettingsHostSectionRoute } from "@/utils/host-routes";
import { test } from "../support/fixtures";
import { openSettings } from "../support/helpers/app";
import {
  captureConnectionsScreenshots,
  openConnectionsSettings,
  startLinkableDaemon,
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

  test("a linked connection opens a detail with status, activity, a message box and settings", async ({
    page,
  }) => {
    const daemon = await startLinkableDaemon();
    try {
      await seedSavedSettingsHosts(page, [daemon]);
      await page.reload();
      await page.evaluate(() => {
        const nonce = localStorage.getItem("@paseo:e2e-seed-nonce");
        if (nonce) localStorage.setItem("@paseo:e2e-disable-default-seed-once", nonce);
      });
      await page.goto(buildSettingsHostSectionRoute(daemon.serverId, "plaion-connections"));

      await page.getByTestId("connection-whatsapp-link").click();
      await expect(page.getByTestId("connection-whatsapp-status")).toHaveText("Linked");
      await expect(page.getByTestId("connection-whatsapp-allowed")).toHaveCount(0);

      // The sheet's own test id sits on its frame on desktop and on its header on a phone, so
      // what is inside is found by its own id.
      const detail = page;
      // A change of layout or colour scheme redraws the sheet, so each step is tried until it holds.
      const openDetail = () =>
        expect(async () => {
          if (!(await page.getByTestId("connection-whatsapp-detail").isVisible())) {
            await page.getByTestId("connection-whatsapp-open-detail").click({ timeout: 2000 });
          }
          await expect(detail.getByTestId("connection-whatsapp-online")).toHaveText("Connected", {
            timeout: 2000,
          });
          await expect(detail.getByTestId("connection-whatsapp-activity")).toBeVisible({
            timeout: 2000,
          });
        }).toPass({ timeout: 20_000 });
      const showing = (testId: string) => () =>
        expect(async () => {
          await openDetail();
          await detail.getByTestId(testId).scrollIntoViewIfNeeded({ timeout: 2000 });
        }).toPass({ timeout: 30_000 });
      const openSend = showing("connection-whatsapp-send-text");
      const openSettingsPart = showing("connection-whatsapp-updates");
      const openActivity = showing("connection-whatsapp-activity");
      await openDetail();
      await expect(detail.getByTestId("connection-whatsapp-number")).toHaveText("+15555550100");
      await expect(detail.getByTestId("connection-whatsapp-messagesIn-today")).toHaveText("2");
      await expect(detail.getByTestId("connection-whatsapp-messagesOut-total")).toHaveText("2");

      // Newest first: the scripted exchange ends with the owner asking about updates.
      const activity = detail.getByTestId("connection-whatsapp-activity");
      await expect(activity.getByTestId("connection-activity-reply_out").first()).toContainText(
        "Updates about other agents come every 30 minutes",
      );
      await expect(activity.getByTestId("connection-activity-message_in").first()).toContainText(
        "updates",
      );
      // Two messages from a number that is not allowed: one row, no number, no words.
      const ignored = activity.getByTestId("connection-activity-sender_ignored");
      await expect(ignored).toHaveCount(1);
      await expect(ignored).toContainText("Sender ignored ×2");
      await expect(activity).not.toContainText("hello");
      await expect(activity).not.toContainText("5550199");

      await detail.getByTestId("connection-whatsapp-send-text").fill("Back at five");
      await detail.getByTestId("connection-whatsapp-send").click();
      await expect(detail.getByTestId("connection-whatsapp-send-result")).toHaveText("Sent");
      await expect(activity.getByTestId("connection-activity-message_out").first()).toContainText(
        "Back at five",
      );
      await expect(detail.getByTestId("connection-whatsapp-messagesOut-today")).toHaveText("3");

      await detail.getByTestId("connection-whatsapp-send-test").click();
      await expect(activity.getByTestId("connection-activity-message_out").first()).toContainText(
        "Test message from your host",
      );
      await expect(detail.getByTestId("connection-whatsapp-messagesOut-today")).toHaveText("4");

      await detail.getByTestId("connection-whatsapp-allowed").fill("+1 555 555 0199");
      await detail.getByTestId("connection-whatsapp-allowed-save").click();
      await expect(detail.getByTestId("connection-whatsapp-allowed")).toHaveValue("+15555550199");
      await expect(detail.getByTestId("connection-whatsapp-allowed-save")).toBeDisabled();
      await expect(detail.getByTestId("connection-whatsapp-updates")).toContainText("Every 30 min");

      await captureConnectionsScreenshots(page, "desktop-connection-detail", openDetail);
      await captureConnectionsScreenshots(page, "desktop-connection-send", openSend);
      await captureConnectionsScreenshots(page, "desktop-connection-settings", openSettingsPart);
      await captureConnectionsScreenshots(page, "desktop-connection-activity", openActivity);

      // The phone layout is another shell, so the sheet is opened again in it.
      await page.setViewportSize({ width: 390, height: 844 });
      await openDetail();
      await expect(detail.getByTestId("connection-whatsapp-number")).toHaveText("+15555550100");
      await expect(detail.getByTestId("connection-whatsapp-send")).toBeVisible();
      await captureConnectionsScreenshots(page, "compact-connection-detail", openDetail);
      await captureConnectionsScreenshots(page, "compact-connection-send", openSend);
      await captureConnectionsScreenshots(page, "compact-connection-settings", openSettingsPart);
      await captureConnectionsScreenshots(page, "compact-connection-activity", openActivity);
    } finally {
      await daemon.close();
    }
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
