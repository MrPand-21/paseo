import { describe, expect, it } from "vitest";
import type { Hold, UsageWindow } from "./policy.js";
import type { RotationAccount } from "./rotator.js";
import {
  answerRotationGetRequest,
  answerRotationSetRequest,
  type RotationSettingsHost,
  type SavedRotation,
} from "./settings.js";
import type { Wait } from "./waits.js";

const NOW = new Date("2026-12-19T18:00:00.000Z");
const ROOM: UsageWindow[] = [{ kind: "five_hour", usedPercent: 12 }];

const login = (provider: string, base: string, enabled = true): RotationAccount => ({
  provider,
  base,
  enabled,
  label: provider.toUpperCase(),
});

function createHost(
  options: {
    saved?: SavedRotation;
    accounts?: RotationAccount[];
    usage?: Record<string, UsageWindow[] | null>;
    holds?: Hold[];
    waits?: Wait[];
  } = {},
) {
  let saved = options.saved;
  const usageRequests: string[][] = [];
  const host: RotationSettingsHost = {
    now: () => NOW,
    saved: async () => saved,
    update: async (change) => {
      saved = change(saved ?? {});
    },
    accounts: () =>
      options.accounts ?? [
        login("claude", "claude"),
        login("claude-b", "claude"),
        login("codex", "codex"),
      ],
    usage: async (targets) => {
      usageRequests.push(targets.map((target) => target.provider));
      return targets.map((target) => options.usage?.[target.provider] ?? null);
    },
    holds: { active: async () => options.holds ?? [] },
    waits: { all: async () => options.waits ?? [] },
  };
  return { host, usageRequests, saved: () => saved };
}

const get = (host: RotationSettingsHost | null) =>
  answerRotationGetRequest({ type: "plaion.rotation.get.request", requestId: "r1" }, host);

describe("rotation settings", () => {
  it("lists the logins of a provider that has more than one, and is on by default", async () => {
    const { host, usageRequests } = createHost({ usage: { claude: ROOM } });

    expect(await get(host)).toEqual({
      type: "plaion.rotation.get.response",
      payload: {
        requestId: "r1",
        enabled: true,
        accounts: [
          { provider: "claude", base: "claude", label: "CLAUDE", excluded: false, usage: ROOM },
          { provider: "claude-b", base: "claude", label: "CLAUDE-B", excluded: false, usage: null },
        ],
      },
    });
    expect(usageRequests).toEqual([["claude", "claude-b"]]);
  });

  it("leaves out a provider whose second login is disabled", async () => {
    const { host } = createHost({
      accounts: [login("claude", "claude"), login("claude-b", "claude", false)],
    });

    expect((await get(host)).payload.accounts).toEqual([]);
  });

  it("reads each provider's logins in their own usage request", async () => {
    const { host, usageRequests } = createHost({
      accounts: [
        login("claude", "claude"),
        login("mock", "mock"),
        login("claude-b", "claude"),
        login("mock-second", "mock"),
      ],
    });

    await get(host);

    expect(usageRequests).toEqual([
      ["claude", "claude-b"],
      ["mock", "mock-second"],
    ]);
  });

  it("shows a login's hold, its exclusion, and the agents that wait for it", async () => {
    const { host } = createHost({
      saved: { enabled: false, exclude: ["claude-b"] },
      holds: [
        {
          provider: "claude",
          until: "2026-12-19T21:20:00.000Z",
          window: "five_hour",
          source: "rotation",
        },
      ],
      waits: [
        { agentId: "a2", provider: "claude-b", until: "2026-12-19T22:01:00.000Z", model: null },
        { agentId: "a1", provider: "claude-b", until: "2026-12-19T20:01:00.000Z", model: null },
      ],
    });

    const { payload } = await get(host);

    expect(payload.enabled).toBe(false);
    expect(payload.accounts).toEqual([
      expect.objectContaining({
        provider: "claude",
        excluded: false,
        holdUntil: "2026-12-19T21:20:00.000Z",
      }),
      expect.objectContaining({
        provider: "claude-b",
        excluded: true,
        waiting: { agents: 2, until: "2026-12-19T20:01:00.000Z" },
      }),
    ]);
    expect(payload.accounts[0]).not.toHaveProperty("waiting");
    expect(payload.accounts[1]).not.toHaveProperty("holdUntil");
  });

  it("answers off with no logins before the daemon has wired rotation", async () => {
    expect((await get(null)).payload).toEqual({ requestId: "r1", enabled: false, accounts: [] });
  });

  it("saves the switch and leaves the excluded logins as they were", async () => {
    const { host, saved } = createHost({ saved: { exclude: ["claude-b"] } });

    const response = await answerRotationSetRequest(
      { type: "plaion.rotation.set.request", requestId: "r2", enabled: false },
      host,
    );

    expect(saved()).toEqual({ enabled: false, exclude: ["claude-b"] });
    expect(response.payload).toMatchObject({ requestId: "r2", enabled: false, error: null });
  });

  it("excludes a login, includes it again, and answers with the new state", async () => {
    const { host, saved } = createHost({ saved: { enabled: true, exclude: ["claude-b"] } });
    const set = (provider: string, excluded: boolean) =>
      answerRotationSetRequest(
        {
          type: "plaion.rotation.set.request",
          requestId: "r3",
          account: { provider, excluded },
        },
        host,
      );

    const excluded = await set("claude", true);
    expect(saved()).toEqual({ enabled: true, exclude: ["claude", "claude-b"] });
    expect(excluded.payload.accounts.map((account) => account.excluded)).toEqual([true, true]);

    await set("claude", true);
    const included = await set("claude-b", false);
    expect(saved()).toEqual({ enabled: true, exclude: ["claude"] });
    expect(included.payload.accounts.map((account) => account.excluded)).toEqual([true, false]);
  });

  it("answers with the reason and the unchanged state when the change cannot be saved", async () => {
    const { host } = createHost();
    host.update = async () => {
      throw new Error("config.json is read-only");
    };

    const response = await answerRotationSetRequest(
      { type: "plaion.rotation.set.request", requestId: "r4", enabled: false },
      host,
    );

    expect(response.payload).toMatchObject({ enabled: true, error: "config.json is read-only" });
  });
});
