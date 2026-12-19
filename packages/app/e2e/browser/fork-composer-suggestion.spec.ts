import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test as baseTest } from "../support/fixtures";
import { expectAgentIdle } from "../support/helpers/agent-stream";
import { composerLocator, submitMessage } from "../support/helpers/composer";
import { daemonWsRoutePattern } from "../support/helpers/daemon-port";
import {
  openAgentRoute,
  seedMockAgentWorkspace,
  type MockAgentWorkspace,
} from "../support/helpers/mock-agent";
import { parseWsJsonFrame } from "../support/helpers/ws-frames";

const APP_SETTINGS_KEY = "@paseo:app-settings";
const SUGGESTION = "Run the tests";
const SCREENSHOT_DIR = "/tmp/paseo-fork-composer-suggestion-screenshots";
const REQUEST_TYPE = "plaion.composer.suggest_next_message.request";
const RESPONSE_TYPE = "plaion.composer.suggest_next_message.response";

interface SessionFrame {
  type?: string;
  message?: {
    type?: string;
    agentId?: string;
    requestId?: string;
    payload?: { status?: string; features?: Record<string, unknown> };
  };
}

interface SuggestionHost {
  /** Agent ids the app asked a suggestion for, in order. */
  requests: string[];
}

const test = baseTest.extend<{ agent: MockAgentWorkspace }>({
  agent: async ({ page: _page }, provide) => {
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "fork-composer-suggestion-",
      title: "Composer suggestion",
    });
    await provide(agent);
    await agent.cleanup();
  },
});

/**
 * Answers every suggestion request in the daemon's place, so no model runs. `advertised: false`
 * removes the feature flag from `server_info`, which is what an unmodified daemon sends.
 */
async function installSuggestionHost(
  page: Page,
  options: { advertised?: boolean } = {},
): Promise<SuggestionHost> {
  const host: SuggestionHost = { requests: [] };
  await page.routeWebSocket(daemonWsRoutePattern(), (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((frame) => {
      const request = parseWsJsonFrame<SessionFrame>(frame)?.message;
      if (request?.type !== REQUEST_TYPE || !request.agentId || !request.requestId) {
        server.send(frame);
        return;
      }
      host.requests.push(request.agentId);
      ws.send(
        JSON.stringify({
          type: "session",
          message: {
            type: RESPONSE_TYPE,
            payload: {
              requestId: request.requestId,
              agentId: request.agentId,
              suggestion: SUGGESTION,
              error: null,
            },
          },
        }),
      );
    });
    server.onMessage((frame) => {
      const parsed = options.advertised === false ? parseWsJsonFrame<SessionFrame>(frame) : null;
      const payload = parsed?.message?.payload;
      if (payload?.status === "server_info" && payload.features) {
        delete payload.features.plaionComposerSuggestion;
        ws.send(JSON.stringify(parsed));
        return;
      }
      ws.send(frame);
    });
  });
  return host;
}

function ghostText(page: Page) {
  return page.getByTestId("composer-suggestion-text").filter({ visible: true });
}

async function finishTurn(page: Page, agent: MockAgentWorkspace, prompt: string): Promise<void> {
  await submitMessage(page, prompt);
  await expect(page.getByTestId("user-message").filter({ hasText: prompt })).toBeVisible();
  await agent.client.waitForFinish(agent.agentId, 30_000);
  await expectAgentIdle(page);
}

test.describe("Composer next-message suggestion", () => {
  test("shows the suggestion after a turn and Tab takes it without sending", async ({
    page,
    agent,
  }) => {
    const host = await installSuggestionHost(page);
    await openAgentRoute(page, agent);

    await finishTurn(page, agent, "First prompt");

    await expect(ghostText(page)).toHaveText(SUGGESTION);
    await expect(composerLocator(page)).toHaveValue("");
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/ghost.png` });

    await composerLocator(page).focus();
    await page.keyboard.press("Tab");

    await expect(composerLocator(page)).toHaveValue(SUGGESTION);
    await expect(composerLocator(page)).toBeFocused();
    await expect(ghostText(page)).toHaveCount(0);
    expect(
      await composerLocator(page).evaluate((input: HTMLTextAreaElement) => [
        input.selectionStart,
        input.selectionEnd,
      ]),
    ).toEqual([SUGGESTION.length, SUGGESTION.length]);
    await expect(page.getByTestId("user-message")).toHaveCount(1);
    await expectAgentIdle(page);
    expect(host.requests).toEqual([agent.agentId]);
  });

  test("typing dismisses the suggestion for that turn", async ({ page, agent }) => {
    const host = await installSuggestionHost(page);
    await openAgentRoute(page, agent);
    await finishTurn(page, agent, "First prompt");
    await expect(ghostText(page)).toHaveText(SUGGESTION);

    await composerLocator(page).focus();
    await page.keyboard.type("n");
    await expect(ghostText(page)).toHaveCount(0);

    await page.keyboard.press("Backspace");
    await expect(composerLocator(page)).toHaveValue("");
    await expect(composerLocator(page)).toHaveAttribute("placeholder", /.+/);
    await expect(ghostText(page)).toHaveCount(0);
    expect(host.requests).toEqual([agent.agentId]);
  });

  test("Escape dismisses the suggestion and Tab goes back to moving focus", async ({
    page,
    agent,
  }) => {
    await installSuggestionHost(page);
    await openAgentRoute(page, agent);
    await finishTurn(page, agent, "First prompt");
    await expect(ghostText(page)).toHaveText(SUGGESTION);

    await composerLocator(page).focus();
    await page.keyboard.press("Escape");
    await expect(ghostText(page)).toHaveCount(0);

    await composerLocator(page).focus();
    await page.keyboard.press("Tab");
    await expect(composerLocator(page)).not.toBeFocused();
    await expect(composerLocator(page)).toHaveValue("");
  });

  test("asks for nothing while the setting is off", async ({ page, agent }) => {
    await page.addInitScript((settingsKey) => {
      localStorage.setItem(settingsKey, JSON.stringify({ composerSuggestionsEnabled: false }));
    }, APP_SETTINGS_KEY);
    const host = await installSuggestionHost(page);
    await openAgentRoute(page, agent);

    await finishTurn(page, agent, "First prompt");
    await finishTurn(page, agent, "Second prompt");

    await expect(ghostText(page)).toHaveCount(0);
    expect(host.requests).toEqual([]);
  });

  test("asks for nothing from a daemon that does not advertise the feature", async ({
    page,
    agent,
  }) => {
    const host = await installSuggestionHost(page, { advertised: false });
    await openAgentRoute(page, agent);

    await finishTurn(page, agent, "First prompt");
    await finishTurn(page, agent, "Second prompt");

    await expect(ghostText(page)).toHaveCount(0);
    expect(host.requests).toEqual([]);
  });
});
