import { createTempDirSync, removeTempDirSync } from "../../../test-utils/temp-dir.js";
import { describe, expect, it, onTestFinished } from "vitest";
import { createTestLogger } from "../../../test-utils/test-logger.js";
import type { FailedForegroundTurn, TurnFailureVerdict } from "../../agent/agent-manager.js";
import { createHoldStore, holdsFilePath } from "./holds.js";
import type { UsageWindow } from "./policy.js";
import {
  advanceRotation,
  continuePrompt,
  createRotator,
  describeTime,
  type AgentRotation,
  type RotationAccount,
  type RotationEvent,
  type RotationMove,
  type RotationSettings,
} from "./rotator.js";

const NOW = new Date("2026-12-19T18:00:00.000Z");
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();
const ROOM: UsageWindow[] = [
  { kind: "five_hour", usedPercent: 10, resetsAt: at(3) },
  { kind: "weekly", usedPercent: 10, resetsAt: at(72) },
];
const FULL: UsageWindow[] = [
  { kind: "five_hour", usedPercent: 100, resetsAt: at(3) },
  { kind: "weekly", usedPercent: 40, resetsAt: at(72) },
];

describe("advanceRotation", () => {
  const idle: AgentRotation = { phase: "idle" };
  const rotating: AgentRotation = { phase: "rotating", from: "a" };
  const continued: AgentRotation = { phase: "continued", from: "a", to: "b" };
  const exhausted: AgentRotation = { phase: "exhausted" };
  const cases: Array<[string, AgentRotation, RotationEvent, AgentRotation]> = [
    ["a limit failure starts a rotation", idle, { type: "limit_failed", provider: "a" }, rotating],
    [
      "a limit failure after an exhausted one tries again",
      exhausted,
      { type: "limit_failed", provider: "a" },
      rotating,
    ],
    ["the move continues the agent", rotating, { type: "moved", to: "b" }, continued],
    [
      "no free account ends the rotation exhausted",
      rotating,
      { type: "exhausted", firstFree: { provider: "b", at: at(3) } },
      { phase: "exhausted", firstFree: { provider: "b", at: at(3) } },
    ],
    ["a failed move gives up", rotating, { type: "gave_up" }, idle],
    ["the continued turn ending frees the next retry", continued, { type: "turn_ended" }, idle],
    [
      "a limit failure of the continued turn is not retried",
      continued,
      { type: "limit_failed", provider: "b" },
      idle,
    ],
    ["a turn ending mid-rotation changes nothing", rotating, { type: "turn_ended" }, rotating],
    ["a turn ending while idle changes nothing", idle, { type: "turn_ended" }, idle],
  ];

  it.each(cases)("%s", (_name, state, event, expected) => {
    expect(advanceRotation(state, event)).toEqual(expected);
  });
});

function limitFailure(agentId: string, provider: string): FailedForegroundTurn {
  return {
    agentId,
    provider,
    model: "claude-opus-5-5",
    event: {
      type: "turn_failed",
      provider,
      error: "You've hit your 5-hour limit",
      code: "rate_limit",
      turnId: `${agentId}-turn`,
    },
  };
}

function createHarness(
  options: {
    accounts?: RotationAccount[];
    usage?: Record<string, UsageWindow[] | null>;
    settings?: Partial<RotationSettings>;
    move?: (move: RotationMove) => Promise<void>;
  } = {},
) {
  const home = createTempDirSync("paseo-rotator-");
  onTestFinished(() => removeTempDirSync(home));
  const holds = createHoldStore({ file: holdsFilePath(home) });
  const moves: RotationMove[] = [];
  const published: Array<{ agentId: string; notice: string }> = [];
  const usageRequests: string[][] = [];
  const usage = options.usage ?? { claude: FULL, "claude-b": ROOM, "claude-c": ROOM };
  const rotator = createRotator({
    logger: createTestLogger(),
    now: () => NOW,
    timeZone: "UTC",
    settings: async () => ({ enabled: true, exclude: [], capPercent: 95, ...options.settings }),
    accounts: () =>
      options.accounts ?? [
        { provider: "claude", base: "claude", enabled: true, label: "Claude" },
        { provider: "claude-b", base: "claude", enabled: true, label: "Claude B" },
        { provider: "claude-c", base: "claude", enabled: true, label: "Claude C" },
        { provider: "codex", base: "codex", enabled: true, label: "Codex" },
      ],
    usage: async (targets) => {
      usageRequests.push(targets.map((target) => target.provider));
      return targets.map((target) => usage[target.provider] ?? null);
    },
    holds,
    backgroundCommands: () => ["npm run dev"],
    move:
      options.move ??
      (async (move) => {
        moves.push(move);
        move.onContinued();
      }),
    publishFailure: async (agentId, _event, notice) => {
      published.push({ agentId, notice });
    },
  });
  const settle = async (verdict: TurnFailureVerdict) => {
    if (verdict.kind === "take_over") verdict.start();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { rotator, holds, moves, published, usageRequests, settle };
}

describe("rotator", () => {
  it("leaves a failure that is not a usage limit alone", async () => {
    const { rotator, usageRequests } = createHarness();
    const turn = limitFailure("agent-1", "claude");

    expect(await rotator.onTurnFailed({ ...turn, event: { ...turn.event, code: "auth" } })).toEqual(
      { kind: "publish" },
    );
    expect(usageRequests).toEqual([]);
  });

  it("holds the failed account and continues the agent on the account with room", async () => {
    const { rotator, holds, moves, settle } = createHarness();

    const verdict = await rotator.onTurnFailed(limitFailure("agent-1", "claude"));
    expect(verdict.kind).toBe("take_over");
    expect(moves).toEqual([]);
    await settle(verdict);

    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({
      agentId: "agent-1",
      to: "claude-b",
      cause: { kind: "usage_limit", window: "five_hour", resetsAt: at(3) },
    });
    expect(moves[0]!.prompt).toContain("Continue where you left off");
    expect(moves[0]!.prompt).toContain("- npm run dev");
    expect(await holds.active(NOW)).toEqual([
      { provider: "claude", until: at(3), window: "five_hour", source: "rotation" },
    ]);
    expect(rotator.phaseOf("agent-1")).toEqual({
      phase: "continued",
      from: "claude",
      to: "claude-b",
    });
  });

  it("prefers the limit the agent's own provider reported over the cached reading", async () => {
    const { rotator, moves, settle } = createHarness({
      usage: {
        claude: [{ kind: "five_hour", usedPercent: 70, resetsAt: at(1) }],
        "claude-b": ROOM,
      },
    });
    rotator.observeUsage("agent-1", [{ kind: "weekly", usedPercent: 100, resetsAt: at(50) }]);

    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    expect(moves[0]!.cause).toEqual({ kind: "usage_limit", window: "weekly", resetsAt: at(50) });
  });

  it("gives no reset time when it does not know which limit was reached", async () => {
    const { rotator, moves, settle } = createHarness({
      usage: { claude: null, "claude-b": ROOM },
    });

    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    expect(moves[0]!.cause).toEqual({ kind: "usage_limit", window: "unknown" });
  });

  it("lands two agents that fail together on the same new account, one move at a time", async () => {
    const running: string[] = [];
    let concurrent = 0;
    let mostConcurrent = 0;
    const { rotator, settle } = createHarness({
      move: async (move) => {
        concurrent += 1;
        mostConcurrent = Math.max(mostConcurrent, concurrent);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running.push(`${move.agentId}->${move.to}`);
        move.onContinued();
        concurrent -= 1;
      },
    });

    const both = [
      rotator.onTurnFailed(limitFailure("agent-1", "claude")).then(settle),
      rotator.onTurnFailed(limitFailure("agent-2", "claude")).then(settle),
    ];
    await Promise.all(both);
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(running).toEqual(["agent-1->claude-b", "agent-2->claude-b"]);
    expect(mostConcurrent).toBe(1);
  });

  it("does not move an agent to an excluded account", async () => {
    const { rotator, moves, settle } = createHarness({ settings: { exclude: ["claude-b"] } });

    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    expect(moves.map((move) => move.to)).toEqual(["claude-c"]);
  });

  it("publishes the failure untouched when rotation is turned off", async () => {
    const { rotator, holds, usageRequests } = createHarness({ settings: { enabled: false } });

    expect(await rotator.onTurnFailed(limitFailure("agent-1", "claude"))).toEqual({
      kind: "publish",
    });
    expect(usageRequests).toEqual([]);
    expect(await holds.active(NOW)).toEqual([]);
  });

  it("publishes the failure without reading usage when the provider has one account", async () => {
    const { rotator, usageRequests } = createHarness();

    expect(await rotator.onTurnFailed(limitFailure("agent-1", "codex"))).toEqual({
      kind: "publish",
    });
    expect(usageRequests).toEqual([]);
    expect(rotator.phaseOf("agent-1")).toEqual({ phase: "idle" });
  });

  it("publishes the failure with the account that frees first when every account is spent", async () => {
    const { rotator, moves } = createHarness({
      usage: {
        claude: FULL,
        "claude-b": [{ kind: "five_hour", usedPercent: 100, resetsAt: at(2) }],
        "claude-c": null,
      },
    });

    expect(await rotator.onTurnFailed(limitFailure("agent-1", "claude"))).toEqual({
      kind: "publish",
      notice: "No other account is free right now. Claude B frees first, at 20:00.",
    });
    expect(moves).toEqual([]);
    expect(rotator.phaseOf("agent-1")).toEqual({
      phase: "exhausted",
      firstFree: { provider: "claude-b", at: at(2) },
    });
  });

  it("does not rotate a second time when the continued turn hits a limit too", async () => {
    const { rotator, holds, moves, settle } = createHarness();
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    const verdict = await rotator.onTurnFailed(limitFailure("agent-1", "claude-b"));

    expect(verdict).toEqual({
      kind: "publish",
      notice:
        "Claude B reached its usage limit right after the switch. One failed turn is retried on one other account, so the agent stops here.",
    });
    expect(moves).toHaveLength(1);
    expect((await holds.active(NOW)).map((hold) => hold.provider).sort()).toEqual([
      "claude",
      "claude-b",
    ]);
    expect(rotator.phaseOf("agent-1")).toEqual({ phase: "idle" });
  });

  it("rotates again on a later limit once the continued turn has ended", async () => {
    const { rotator, moves, settle } = createHarness();
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));
    rotator.onTurnEnded("agent-1");

    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude-b")));

    expect(moves.map((move) => move.to)).toEqual(["claude-b", "claude-c"]);
  });

  it("publishes the absorbed failure when the move fails, and can rotate again later", async () => {
    let fail = true;
    const { rotator, published, settle } = createHarness({
      move: async (move) => {
        if (fail) throw new Error("claude-b is not signed in");
        move.onContinued();
      },
    });

    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    expect(published).toEqual([
      { agentId: "agent-1", notice: "Could not continue on Claude B: claude-b is not signed in" },
    ]);
    expect(rotator.phaseOf("agent-1")).toEqual({ phase: "idle" });

    fail = false;
    const again = await rotator.onTurnFailed(limitFailure("agent-1", "claude"));
    expect(again.kind).toBe("take_over");
    await settle(again);
  });
});

describe("continuePrompt", () => {
  it("lists the background commands the switch stopped, and nothing when there were none", () => {
    expect(continuePrompt([])).not.toContain("background");
    expect(continuePrompt(["npm run dev", "tail -f app.log"])).toContain(
      "- npm run dev\n- tail -f app.log",
    );
  });
});

describe("describeTime", () => {
  it("gives the clock time today and adds the day otherwise", () => {
    expect(describeTime("2026-12-19T21:20:00.000Z", NOW, "UTC")).toBe("21:20");
    expect(describeTime("2026-12-22T09:05:00.000Z", NOW, "UTC")).toBe("09:05 on Tue 22 Dec");
  });
});
