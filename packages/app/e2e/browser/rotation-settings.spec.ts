import { expect } from "@playwright/test";
import { test } from "../support/fixtures";
import { stripHostFeature } from "../support/helpers/connections";
import {
  captureRotationScreenshots,
  openProvidersSettings,
  readExcludedLogins,
  ROTATION_LOGINS,
  seedRotationHoldAndWait,
  seedRotationLogins,
} from "../support/helpers/rotation";
import { getE2EDaemonPort } from "../support/helpers/daemon-port";

const [WORK, HOME] = ROTATION_LOGINS;

test.describe("Account rotation settings", () => {
  test("excluding a login from rotation is saved on the host", async ({ page }) => {
    const seed = await seedRotationLogins();
    const clearHoldAndWait = await seedRotationHoldAndWait({
      held: WORK.id,
      awaited: HOME.id,
      until: new Date(Date.now() + 3 * 60 * 60 * 1000),
    });
    try {
      await openProvidersSettings(page);

      const block = page.getByTestId("rotation-settings");
      await expect(block).toBeVisible();
      await expect(block).toContainText("Account rotation");
      await expect(page.getByTestId(`rotation-login-${WORK.id}`)).toContainText(WORK.label);
      await expect(page.getByTestId(`rotation-login-${WORK.id}`)).toContainText("Held until");
      await expect(page.getByTestId(`rotation-login-${HOME.id}`)).toContainText(HOME.label);
      await expect(page.getByTestId(`rotation-login-${HOME.id}`)).toContainText("1 waiting until");
      const enabled = page.getByTestId("rotation-enabled-switch");
      const home = page.getByTestId(`rotation-login-${HOME.id}-switch`);
      await expect(enabled).toBeChecked();
      await expect(home).toBeChecked();
      await captureRotationScreenshots(page, "desktop-rotation");

      await home.click();

      await expect(home).not.toBeChecked();
      await expect.poll(() => readExcludedLogins(seed.client)).toEqual([HOME.id]);

      await page.reload();
      await expect(page.getByTestId(`rotation-login-${HOME.id}-switch`)).not.toBeChecked({
        timeout: 30_000,
      });
      await expect(page.getByTestId(`rotation-login-${WORK.id}-switch`)).toBeChecked();

      await page.getByTestId("rotation-enabled-switch").click();
      await expect.poll(async () => (await seed.client.getPlaionRotation()).enabled).toBe(false);
      await expect(page.getByTestId(`rotation-login-${WORK.id}-switch`)).toBeDisabled();
      await captureRotationScreenshots(page, "desktop-rotation-off");

      await page.getByTestId("rotation-enabled-switch").click();
      await expect.poll(async () => (await seed.client.getPlaionRotation()).enabled).toBe(true);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByTestId("rotation-settings")).toBeVisible();
      await captureRotationScreenshots(page, "compact-rotation");
    } finally {
      await clearHoldAndWait();
      await seed.restore();
    }
  });

  test("the block is hidden on a host with one login per provider", async ({ page }) => {
    await openProvidersSettings(page);

    await expect(page.getByTestId("rotation-settings")).toHaveCount(0);
  });

  test("the block is hidden on a host without the feature", async ({ page }) => {
    const seed = await seedRotationLogins();
    try {
      await stripHostFeature(page, `127.0.0.1:${getE2EDaemonPort()}`, "plaionProviderRotation");
      await openProvidersSettings(page);

      await expect(page.getByTestId(`provider-row-${WORK.id}`)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("rotation-settings")).toHaveCount(0);
    } finally {
      await seed.restore();
    }
  });
});
