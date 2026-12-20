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
  MAX_WAITS,
  type AgentRotation,
  type RotationAccount,
  type RotationEvent,
  type RotationMove,
  type RotationResume,
  type RotationSettings,
} from "./rotator.js";
import { createWaitStore, waitsFilePath } from "./waits.js";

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
  const waiting: AgentRotation = { phase: "waiting", on: "b", until: at(3), attempt: 1 };
  const waking: AgentRotation = { phase: "waking", from: "a", attempt: 1 };
  const waitStarted: RotationEvent = { type: "wait_started", on: "b", until: at(3) };
  const cases: Array<[string, AgentRotation, RotationEvent, AgentRotation]> = [
    ["a limit failure starts a rotation", idle, { type: "limit_failed", provider: "a" }, rotating],
    [
      "a limit failure after an exhausted one tries again",
      exhausted,
      { type: "limit_failed", provider: "a" },
      rotating,
    ],
    ["the move continues the agent", rotating, { type: "moved", to: "b" }, continued],
    ["no account with a known reset ends the rotation", rotating, { type: "exhausted" }, exhausted],
    ["a rotation with no free account waits for the first reset", rotating, waitStarted, waiting],
    ["a wait saved before a restart is taken up again", idle, waitStarted, waiting],
    ["the wait's time coming starts the wake", waiting, { type: "woke", from: "a" }, waking],
    ["a wake that finds room continues the agent", waking, { type: "moved", to: "b" }, continued],
    [
      "a wake that finds no room waits again and counts it",
      waking,
      { type: "wait_started", on: "c", until: at(5) },
      { phase: "waiting", on: "c", until: at(5), attempt: 2 },
    ],
    ["the user acting ends a wait", waiting, { type: "cancelled" }, idle],
    ["the user acting ends a wake under way", waking, { type: "cancelled" }, idle],
    ["a wake that cannot continue gives up", waking, { type: "gave_up" }, idle],
    ["the user acting mid-rotation changes nothing", rotating, { type: "cancelled" }, rotating],
    [
      "the user acting on a continued agent changes nothing",
      continued,
      { type: "cancelled" },
      continued,
    ],
    ["a turn ending during a wait changes nothing", waiting, { type: "turn_ended" }, waiting],
    ["a continued agent does not start a wait", continued, waitStarted, continued],
    ["a wake needs a wait", rotating, { type: "woke", from: "a" }, rotating],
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
    home?: string;
  } = {},
) {
  const home = options.home ?? createTempDirSync("paseo-rotator-");
  if (!options.home) onTestFinished(() => removeTempDirSync(home));
  const holds = createHoldStore({ file: holdsFilePath(home) });
  const waits = createWaitStore({ file: waitsFilePath(home) });
  const moves: RotationMove[] = [];
  const resumes: RotationResume[] = [];
  const announced: Array<{ agentId: string; message: string; cause: unknown }> = [];
  const published: Array<{ agentId: string; notice: string }> = [];
  const usageRequests: string[][] = [];
  const usage = options.usage ?? { claude: FULL, "claude-b": ROOM, "claude-c": ROOM };
  const clock = { now: NOW };
  const agents = new Map<string, string | null>();
  const timers: Array<{ at: Date; run: () => void; cancelled: boolean }> = [];
  const settings = { enabled: true, exclude: [], capPercent: 95, ...options.settings };
  const rotator = createRotator({
    logger: createTestLogger(),
    now: () => clock.now,
    timeZone: "UTC",
    settings: async () => settings,
    waits,
    schedule: (when, run) => {
      const timer = { at: when, run, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    agentProvider: async (agentId) => (agents.has(agentId) ? agents.get(agentId)! : "claude"),
    announceWait: async (agentId, message, cause) => {
      announced.push({ agentId, message, cause });
    },
    resume: async (resume) => {
      resumes.push(resume);
      resume.onContinued();
    },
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
  const settle = async (verdict?: TurnFailureVerdict) => {
    if (verdict?.kind === "take_over") verdict.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  /** Moves the clock to the pending wake and runs it. */
  const fireWake = async () => {
    const timer = timers.findLast((entry) => !entry.cancelled)!;
    timer.cancelled = true;
    clock.now = timer.at;
    timer.run();
    await settle();
  };
  const pendingWakes = () => timers.filter((entry) => !entry.cancelled).map((entry) => entry.at);
  return {
    rotator,
    holds,
    waits,
    moves,
    resumes,
    announced,
    published,
    usage,
    usageRequests,
    settings,
    agents,
    clock,
    home,
    settle,
    fireWake,
    pendingWakes,
  };
}

const SPENT = {
  claude: FULL,
  "claude-b": [{ kind: "five_hour" as const, usedPercent: 100, resetsAt: at(2) }],
  "claude-c": null,
};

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

  it("waits out its own one-hour hold and tries again when no reading says when a limit resets", async () => {
    const { rotator, moves, resumes, pendingWakes, settle, fireWake } = createHarness({
      usage: { claude: null, "claude-b": null, "claude-c": null },
    });

    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    expect(pendingWakes()).toEqual([new Date(Date.parse(at(1)) + 60_000)]);
    await fireWake();
    expect(moves).toEqual([]);
    expect(resumes.map((resume) => resume.agentId)).toEqual(["agent-1"]);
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

describe("an agent with every account spent", () => {
  it("waits for the first reset plus a minute, saves the wait, and says what it waits for", async () => {
    const { rotator, waits, announced, published, pendingWakes, settle } = createHarness({
      usage: SPENT,
    });

    const verdict = await rotator.onTurnFailed(limitFailure("agent-1", "claude"));
    expect(verdict.kind).toBe("take_over");
    await settle(verdict);

    const until = new Date(Date.parse(at(2)) + 60_000);
    expect(rotator.phaseOf("agent-1")).toEqual({
      phase: "waiting",
      on: "claude-b",
      until: until.toISOString(),
      attempt: 1,
    });
    expect(pendingWakes()).toEqual([until]);
    expect(await waits.all()).toEqual([
      {
        agentId: "agent-1",
        provider: "claude-b",
        until: until.toISOString(),
        model: "claude-opus-5-5",
      },
    ]);
    expect(announced).toEqual([
      {
        agentId: "agent-1",
        message: "Waiting for usage reset at 20:00 on Claude B",
        cause: { kind: "usage_wait", resetsAt: at(2), account: "Claude B" },
      },
    ]);
    expect(published).toEqual([]);
  });

  it("continues on the awaited account when the wake fires, and forgets the wait", async () => {
    const { rotator, waits, moves, resumes, settle, fireWake } = createHarness({ usage: SPENT });
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    await fireWake();

    expect(moves.map((move) => `${move.agentId}->${move.to}`)).toEqual(["agent-1->claude-b"]);
    expect(moves[0]!.cause).toEqual({ kind: "usage_limit", window: "five_hour", resetsAt: at(3) });
    expect(resumes).toEqual([]);
    expect(await waits.all()).toEqual([]);
    expect(rotator.phaseOf("agent-1")).toEqual({
      phase: "continued",
      from: "claude",
      to: "claude-b",
    });
  });

  it("continues with a plain turn when its own account frees first", async () => {
    const { rotator, moves, resumes, settle, fireWake } = createHarness({
      usage: {
        claude: [{ kind: "five_hour", usedPercent: 100, resetsAt: at(1) }],
        "claude-b": [{ kind: "weekly", usedPercent: 100, resetsAt: at(40) }],
        "claude-c": null,
      },
    });
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));
    expect(rotator.phaseOf("agent-1")).toMatchObject({ phase: "waiting", on: "claude" });

    await fireWake();

    expect(moves).toEqual([]);
    expect(resumes.map((resume) => resume.agentId)).toEqual(["agent-1"]);
    expect(resumes[0]!.prompt).toContain("The limit has reset. Continue where you left off.");
    expect(rotator.phaseOf("agent-1")).toEqual({
      phase: "continued",
      from: "claude",
      to: "claude",
    });
  });

  it("sends nothing once the user has acted, and drops the saved wait", async () => {
    const { rotator, waits, moves, resumes, published, pendingWakes, settle } = createHarness({
      usage: SPENT,
    });
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    rotator.onUserActed("agent-1");
    await settle();

    expect(rotator.phaseOf("agent-1")).toEqual({ phase: "idle" });
    expect(pendingWakes()).toEqual([]);
    expect(await waits.all()).toEqual([]);
    expect([moves, resumes, published]).toEqual([[], [], []]);
  });

  it("waits again for the new first reset when the wake finds no room", async () => {
    const { rotator, usage, announced, moves, pendingWakes, settle, fireWake } = createHarness({
      usage: { ...SPENT },
    });
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));
    usage["claude-b"] = [{ kind: "five_hour", usedPercent: 100, resetsAt: at(6) }];

    await fireWake();

    expect(moves).toEqual([]);
    // Claude's own five-hour window, full until the third hour, now frees before Claude B.
    expect(rotator.phaseOf("agent-1")).toMatchObject({
      phase: "waiting",
      on: "claude",
      attempt: 2,
    });
    expect(pendingWakes()).toEqual([new Date(Date.parse(at(3)) + 60_000)]);
    expect(announced.map((line) => line.message)).toEqual([
      "Waiting for usage reset at 20:00 on Claude B",
      "Waiting for usage reset at 21:00 on Claude",
    ]);
  });

  it(`publishes the failure after ${MAX_WAITS} waits found no room`, async () => {
    const harness = createHarness({ usage: { ...SPENT } });
    const { rotator, usage, published, waits, settle, fireWake } = harness;
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    for (let wake = 1; wake <= MAX_WAITS; wake += 1) {
      const next = new Date(harness.clock.now.getTime() + 5 * 3_600_000).toISOString();
      usage.claude = [{ kind: "five_hour", usedPercent: 100, resetsAt: next }];
      usage["claude-b"] = [{ kind: "five_hour", usedPercent: 100, resetsAt: next }];
      rotator.observeUsage("agent-1", usage.claude);
      await harness.holds.place(
        { provider: "claude", until: next, window: "five_hour", source: "rotation" },
        harness.clock.now,
      );
      expect(published).toEqual([]);
      await fireWake();
    }

    expect(published).toHaveLength(1);
    expect(published[0]!.notice).toMatch(/^No other account is free right now\. Claude/);
    expect(rotator.phaseOf("agent-1")).toEqual({ phase: "idle" });
    expect(await waits.all()).toEqual([]);
  });

  it("drops the wait of an agent that was archived or deleted meanwhile", async () => {
    const { rotator, agents, waits, moves, published, settle, fireWake } = createHarness({
      usage: SPENT,
    });
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));
    agents.set("agent-1", null);

    await fireWake();

    expect([moves, published, await waits.all()]).toEqual([[], [], []]);
    expect(rotator.phaseOf("agent-1")).toEqual({ phase: "idle" });
  });

  it("stops with the failure when rotation was turned off during the wait", async () => {
    const { rotator, settings, moves, published, settle, fireWake } = createHarness({
      usage: SPENT,
    });
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));
    settings.enabled = false;

    await fireWake();

    expect(moves).toEqual([]);
    expect(published).toEqual([
      {
        agentId: "agent-1",
        notice: "Account rotation is off for Claude, so the agent stops at its usage limit.",
      },
    ]);
  });

  it("takes a saved wait up again after a restart and continues the agent at its time", async () => {
    const first = createHarness({ usage: SPENT });
    await first.settle(await first.rotator.onTurnFailed(limitFailure("agent-1", "claude")));
    const until = new Date(Date.parse(at(2)) + 60_000);

    const restarted = createHarness({ usage: SPENT, home: first.home });
    await restarted.rotator.restore();

    expect(restarted.rotator.phaseOf("agent-1")).toEqual({
      phase: "waiting",
      on: "claude-b",
      until: until.toISOString(),
      attempt: 1,
    });
    expect(restarted.pendingWakes()).toEqual([until]);
    await restarted.fireWake();
    expect(restarted.moves.map((move) => move.to)).toEqual(["claude-b"]);
    expect(await restarted.waits.all()).toEqual([]);
  });

  it("gives the daemon a moment to come up before a wake that is already due", async () => {
    const first = createHarness({ usage: SPENT });
    await first.settle(await first.rotator.onTurnFailed(limitFailure("agent-1", "claude")));

    const restarted = createHarness({ usage: SPENT, home: first.home });
    restarted.clock.now = new Date(Date.parse(at(8)));
    await restarted.rotator.restore();

    expect(restarted.pendingWakes()).toEqual([new Date(Date.parse(at(8)) + 10_000)]);
  });

  it("does not wait a second time for the turn a wait continued", async () => {
    const { rotator, usage, pendingWakes, settle, fireWake } = createHarness({
      usage: { ...SPENT },
    });
    await settle(await rotator.onTurnFailed(limitFailure("agent-1", "claude")));
    await fireWake();
    usage["claude-b"] = [{ kind: "five_hour", usedPercent: 100, resetsAt: at(9) }];

    const verdict = await rotator.onTurnFailed(limitFailure("agent-1", "claude-b"));

    expect(verdict.kind).toBe("publish");
    expect(pendingWakes()).toEqual([]);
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
