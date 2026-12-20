import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { gotoAppShell, openSettings } from "./app";
import { wsRoutePatternForPort } from "./daemon-port";
import { getServerId } from "./server-id";

const ARTIFACT_DIR = process.env.PLAION_CONNECTIONS_ARTIFACT_DIR?.trim() || null;

export async function openConnectionsSettings(page: Page, serverId = getServerId()): Promise<void> {
  await gotoAppShell(page);
  await openSettings(page);
  await page.getByTestId("settings-host-section-plaion-connections").click();
  await expect(page).toHaveURL(
    new RegExp(`/settings/hosts/${encodeURIComponent(serverId)}/plaion-connections$`),
  );
  await expect(page.getByTestId("page-title")).toHaveText("Connections");
}

/** Saves `<name>-dark` and `<name>-light` when `PLAION_CONNECTIONS_ARTIFACT_DIR` is set. */
export async function captureConnectionsScreenshots(page: Page, name: string): Promise<void> {
  if (!ARTIFACT_DIR) return;
  await mkdir(ARTIFACT_DIR, { recursive: true });
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(ARTIFACT_DIR, `${name}-${colorScheme}.png`) });
  }
}

/** Makes a daemon look like one from before Connections by dropping its feature flag. */
export function stripConnectionsFeature(page: Page, endpoint: string): Promise<void> {
  return stripHostFeature(page, endpoint, "plaionConnections");
}

/** Makes a daemon look like one from before a feature by dropping its `server_info` flag. */
export async function stripHostFeature(
  page: Page,
  endpoint: string,
  feature: string,
): Promise<void> {
  const port = endpoint.split(":").pop();
  if (!port) {
    throw new Error(`Unexpected daemon endpoint: ${endpoint}`);
  }
  await page.routeWebSocket(wsRoutePatternForPort(port), (browser) => {
    const server = browser.connectToServer();
    browser.onMessage((message) => server.send(message));
    server.onMessage((message) => {
      if (typeof message !== "string") {
        browser.send(message);
        return;
      }
      const envelope = JSON.parse(message);
      if (
        envelope.message?.type === "status" &&
        envelope.message.payload?.status === "server_info" &&
        envelope.message.payload.features
      ) {
        delete envelope.message.payload.features[feature];
      }
      browser.send(JSON.stringify(envelope));
    });
  });
}
