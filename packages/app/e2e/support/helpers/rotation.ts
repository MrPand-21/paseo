import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { gotoAppShell, openSettings } from "./app";
import { connectDaemonClient } from "./daemon-client-loader";
import { getServerId } from "./server-id";
import { openSettingsHostSection } from "./settings";

const ARTIFACT_DIR = process.env.PLAION_ROTATION_ARTIFACT_DIR?.trim() || null;

interface RotationState {
  enabled: boolean;
  accounts: { provider: string; label: string; excluded: boolean }[];
}

export interface RotationDaemonClient {
  connect(): Promise<void>;
  close(): Promise<void>;
  patchDaemonConfig(patch: Record<string, unknown>): Promise<unknown>;
  getPlaionRotation(): Promise<RotationState>;
  setPlaionRotation(input: {
    enabled?: boolean;
    account?: { provider: string; excluded: boolean };
  }): Promise<RotationState>;
}

/** The provider ids of the logins the host keeps out of rotation. */
export async function readExcludedLogins(client: RotationDaemonClient): Promise<string[]> {
  const { accounts } = await client.getPlaionRotation();
  return accounts.filter((account) => account.excluded).map((account) => account.provider);
}

export const ROTATION_LOGINS = [
  { id: "claude-work", label: "Claude (Work)" },
  { id: "claude-home", label: "Claude (Home)" },
] as const;

/**
 * Gives the host two logins of one provider, which is what account rotation needs to have
 * anything to show. They extend Claude with a fixed model list so nothing is launched.
 */
export async function seedRotationLogins(): Promise<{
  client: RotationDaemonClient;
  restore(): Promise<void>;
}> {
  const client = await connectDaemonClient<RotationDaemonClient>({
    clientIdPrefix: "rotation-e2e",
  });
  await client.patchDaemonConfig({
    providers: Object.fromEntries(
      ROTATION_LOGINS.map(({ id, label }) => [
        id,
        {
          extends: "claude",
          label,
          enabled: true,
          command: ["node"],
          models: [{ id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" }],
        },
      ]),
    ),
  });
  return {
    client,
    async restore() {
      for (const { id } of ROTATION_LOGINS) {
        await client.setPlaionRotation({ account: { provider: id, excluded: false } });
      }
      await client.setPlaionRotation({ enabled: true });
      await client
        .patchDaemonConfig({ removeProviders: ROTATION_LOGINS.map(({ id }) => id) })
        .catch(() => undefined);
      await client.close().catch(() => undefined);
    },
  };
}

/**
 * Puts a hold on one login and an agent waiting for another, as a usage limit would, by writing
 * the files rotation keeps in the host's home. Returns a function that removes them.
 */
export async function seedRotationHoldAndWait(input: {
  held: string;
  awaited: string;
  until: Date;
}): Promise<() => Promise<void>> {
  const home = process.env.E2E_PASEO_HOME;
  if (!home) throw new Error("E2E_PASEO_HOME is not set (expected from globalSetup).");
  const until = input.until.toISOString();
  const holds = path.join(home, "rotation-holds.json");
  const waits = path.join(home, "rotation-waits.json");
  await writeFile(
    holds,
    JSON.stringify({
      version: 1,
      holds: [{ provider: input.held, until, window: "five_hour", source: "rotation" }],
    }),
  );
  await writeFile(
    waits,
    JSON.stringify({
      version: 1,
      waits: [{ agentId: "e2e-waiting-agent", provider: input.awaited, until, model: null }],
    }),
  );
  return async () => {
    await rm(holds, { force: true });
    await rm(waits, { force: true });
  };
}

export async function openProvidersSettings(page: Page): Promise<void> {
  await gotoAppShell(page);
  await openSettings(page);
  await openSettingsHostSection(page, getServerId(), "providers");
  await expect(page.getByTestId("provider-list")).toBeVisible({ timeout: 30_000 });
}

/** Saves `<name>-dark` and `<name>-light` when `PLAION_ROTATION_ARTIFACT_DIR` is set. */
export async function captureRotationScreenshots(page: Page, name: string): Promise<void> {
  if (!ARTIFACT_DIR) return;
  await mkdir(ARTIFACT_DIR, { recursive: true });
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(250);
    // A theme change redraws the page from its top, so the block is brought back each time.
    await page
      .getByTestId("rotation-settings")
      .evaluate((block) => block.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(ARTIFACT_DIR, `${name}-${colorScheme}.png`) });
  }
}
