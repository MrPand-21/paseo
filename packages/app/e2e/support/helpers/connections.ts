import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { gotoAppShell, openSettings } from "./app";
import { wsRoutePatternForPort } from "./daemon-port";
import { startIsolatedHostDaemon } from "./isolated-host-daemon";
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

/**
 * A host whose WhatsApp link is a stand-in: Link succeeds at once and a short scripted exchange
 * arrives, without reaching WhatsApp's servers.
 */
export async function startLinkableDaemon(): Promise<{
  serverId: string;
  label: string;
  endpoint: string;
  close(): Promise<void>;
}> {
  const daemon = await startIsolatedHostDaemon("connections-linkable", {
    environment: { ...process.env, PLAION_WHATSAPP_FAKE: "1" },
  });
  return {
    serverId: daemon.serverId,
    label: "Linkable host",
    endpoint: `127.0.0.1:${daemon.port}`,
    close: () => daemon.close(),
  };
}

/**
 * Saves `<name>-dark` and `<name>-light` when `PLAION_CONNECTIONS_ARTIFACT_DIR` is set. A change
 * of colour scheme closes an open sheet, so `ready` puts the page back before each picture.
 */
export async function captureConnectionsScreenshots(
  page: Page,
  name: string,
  ready?: () => Promise<void>,
): Promise<void> {
  if (!ARTIFACT_DIR) return;
  await mkdir(ARTIFACT_DIR, { recursive: true });
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(250);
    if (ready) {
      await ready();
      // A sheet fades in.
      await page.waitForTimeout(500);
    }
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
