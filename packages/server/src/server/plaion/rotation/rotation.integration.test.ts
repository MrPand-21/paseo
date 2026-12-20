import { createTempDirSync, removeTempDirSync } from "../../../test-utils/temp-dir.js";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createTestLogger } from "../../../test-utils/test-logger.js";
import { AgentManager } from "../../agent/agent-manager.js";
import { startAgentRun } from "../../agent/agent-prompt.js";
import type {
  AgentClient,
  AgentPersistenceHandle,
  AgentPromptInput,
  AgentProvider,
  AgentRunOptions,
  AgentRunResult,
  AgentSession,
  AgentSessionConfig,
  AgentStreamEvent,
  ConversationRewindResult,
} from "../../agent/agent-sdk-types.js";
import { AgentStorage } from "../../agent/agent-storage.js";
import { buildProviderRegistry } from "../../agent/provider-registry.js";
import { renderProviderPromptText } from "../../agent/provider-switch/index.js";
import { createStoredAgentTimeline } from "../../agent/timeline/index.js";
import { openTestTimelineDatabase } from "../../agent/timeline/testing.js";
import { holdsFilePath } from "./holds.js";
import { wireProviderRotation } from "./index.js";
import type { UsageWindow } from "./policy.js";
import { waitsFilePath } from "./waits.js";

const CAPABILITIES = {
  supportsStreaming: true,
  supportsSessionPersistence: true,
  supportsDynamicModes: false,
  supportsMcpServers: true,
  supportsReasoningStream: false,
  supportsToolInvocations: true,
  supportsRewindConversation: true,
  supportsRewindFiles: true,
  supportsRewindBoth: false,
} as const;

const NOW = new Date("2026-12-19T18:00:00.000Z");
const RESETS_AT = "2026-12-19T21:20:00.000Z";
const LIMIT_ERROR = "You've hit your 5-hour limit";
const ROOM: UsageWindow[] = [
  { kind: "five_hour", usedPercent: 10, resetsAt: RESETS_AT },
  { kind: "weekly", usedPercent: 10, resetsAt: "2026-12-22T18:00:00.000Z" },
];

/** How a login answers a turn: by itself, or at the usage limit until told otherwise. */
type Answer = { kind: "reply" } | { kind: "usage_limit" } | { kind: "error"; error: string };

class FakeSession implements AgentSession {
  readonly capabilities = CAPABILITIES;
  readonly prompts: string[] = [];
  closed = false;
  private readonly listeners = new Set<(event: AgentStreamEvent) => void>();
  private turnCount = 0;

  constructor(
    readonly id: string,
    readonly provider: AgentProvider,
    private readonly answer: () => Answer,
    private readonly gate: () => Promise<void>,
  ) {}

  subscribe(listener: (event: AgentStreamEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: AgentStreamEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  async startTurn(
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
  ): Promise<{ turnId: string }> {
    this.prompts.push(renderProviderPromptText(prompt));
    this.turnCount += 1;
    const turnId = `${this.provider}-turn-${this.turnCount}`;
    const answer = this.answer();
    void Promise.resolve().then(async () => {
      if (options?.clientMessageId) {
        this.emit({
          type: "timeline",
          provider: this.provider,
          turnId,
          item: {
            type: "user_message",
            text: renderProviderPromptText(prompt),
            messageId: `${this.provider}-msg-${this.turnCount}`,
            clientMessageId: options.clientMessageId,
          },
        });
      }
      await this.gate();
      if (answer.kind === "usage_limit") {
        this.emit({
          type: "usage_observed",
          provider: this.provider,
          sourceId: "claude",
          windows: [{ id: "five_hour", label: "Session", usedPct: 100, resetsAt: RESETS_AT }],
        });
        this.emit({
          type: "turn_failed",
          provider: this.provider,
          turnId,
          error: LIMIT_ERROR,
          code: "rate_limit",
        });
        return;
      }
      if (answer.kind === "error") {
        this.emit({ type: "turn_failed", provider: this.provider, turnId, error: answer.error });
        return;
      }
      this.emit({
        type: "timeline",
        provider: this.provider,
        turnId,
        item: { type: "assistant_message", text: `${this.provider} reply ${this.turnCount}` },
      });
      this.emit({ type: "turn_completed", provider: this.provider, turnId });
      return;
    });
    return { turnId };
  }

  async run(prompt: AgentPromptInput, options?: AgentRunOptions): Promise<AgentRunResult> {
    await this.startTurn(prompt, options);
    return { sessionId: this.id, finalText: "", timeline: [] };
  }

  async *stream(): AsyncGenerator<AgentStreamEvent> {}
  async *streamHistory(): AsyncGenerator<AgentStreamEvent> {}
  async revertConversation(): Promise<ConversationRewindResult> {
    return { kind: "after", retainedMessageId: null };
  }
  async revertFiles(): Promise<void> {}
  async interrupt(): Promise<void> {}
  async getAvailableModes() {
    return [];
  }
  async getCurrentMode() {
    return null;
  }
  async setMode() {}
  async getRuntimeInfo() {
    return { provider: this.provider, sessionId: this.id, model: "claude-opus-5-5" };
  }
  describePersistence(): AgentPersistenceHandle | null {
    return { provider: this.provider, sessionId: this.id };
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

class FakeLogin implements AgentClient {
  readonly capabilities = CAPABILITIES;
  readonly sessions: FakeSession[] = [];
  answer: Answer = { kind: "reply" };
  /** Holds every turn's answer back until it resolves. */
  gate: Promise<void> = Promise.resolve();

  constructor(readonly provider: AgentProvider) {}

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async createSession(_config: AgentSessionConfig): Promise<AgentSession> {
    const session = new FakeSession(
      `${this.provider}-sess-${this.sessions.length + 1}`,
      this.provider,
      () => this.answer,
      () => this.gate,
    );
    this.sessions.push(session);
    return session;
  }

  async resumeSession(handle: AgentPersistenceHandle): Promise<AgentSession> {
    const session = new FakeSession(
      handle.sessionId,
      this.provider,
      () => this.answer,
      () => this.gate,
    );
    this.sessions.push(session);
    return session;
  }
}

const B_RESETS_AT = "2026-12-19T20:00:00.000Z";
const B_SPENT: UsageWindow[] = [{ kind: "five_hour", usedPercent: 100, resetsAt: B_RESETS_AT }];

function createHarness(options: { usageOfB?: UsageWindow[] | null } = {}) {
  const usageOfB = options.usageOfB === undefined ? ROOM : options.usageOfB;
  const home = createTempDirSync("paseo-rotation-home-");
  onTestFinished(() => removeTempDirSync(home));
  const cwd = createTempDirSync("paseo-rotation-cwd-");
  onTestFinished(() => removeTempDirSync(cwd));
  const logger = createTestLogger();
  const storage = new AgentStorage(home, logger);
  const clock = { now: NOW };
  const wakes: Array<{ at: Date; run: () => void; cancelled: boolean }> = [];
  const timeline = createStoredAgentTimeline(openTestTimelineDatabase());
  const claude = new FakeLogin("claude");
  claude.answer = { kind: "usage_limit" };
  const claudeB = new FakeLogin("claude-b");
  const turnOutcomes: string[] = [];
  const manager = new AgentManager({
    logger,
    registry: storage,
    timeline,
    clients: { claude, "claude-b": claudeB },
    providerDefinitions: {
      claude: buildProviderRegistry(logger).claude,
      "claude-b": { enabled: true, derivedFromProviderId: "claude" },
    },
    pluginLifecycle: {
      wait: async () => {},
      before: async (_name, request) => request,
      emit: (name, event) => {
        if (name === "agent.turn.after") {
          turnOutcomes.push((event as { outcome: { kind: string } }).outcome.kind);
        }
      },
    },
  });
  onTestFinished(async () => {
    await manager.flush().catch(() => undefined);
    await timeline.close().catch(() => undefined);
  });

  // The daemon's own listener, with the two things a test cannot have: real logins and their usage.
  const rotation = wireProviderRotation({
    agentManager: manager,
    agentStorage: storage,
    logger,
    paseoHome: home,
    now: () => clock.now,
    timeZone: "UTC",
    schedule: (at, run) => {
      const wake = { at, run, cancelled: false };
      wakes.push(wake);
      return () => {
        wake.cancelled = true;
      };
    },
    settings: async () => undefined,
    accounts: () => [
      { provider: "claude", base: "claude", enabled: true, label: "Claude" },
      { provider: "claude-b", base: "claude", enabled: true, label: "Claude B" },
    ],
    usage: async (targets) =>
      targets.map((target) => (target.provider === "claude-b" ? usageOfB : null)),
  });
  onTestFinished(rotation.dispose);

  const statuses: string[] = [];
  const streamed: AgentStreamEvent[] = [];
  manager.subscribe(
    (event) => {
      if (event.type === "agent_state") statuses.push(event.agent.lifecycle);
      if (event.type === "agent_stream" && event.event.type !== "timeline") {
        streamed.push(event.event);
      }
    },
    { replayState: false },
  );

  const sendAndWait = async (agentId: string, prompt: string) => {
    const dispatch = await startAgentRun(manager, agentId, prompt, logger, {
      runOptions: { clientMessageId: randomUUID() },
    });
    if (dispatch.disposition === "turn_started") await dispatch.started;
    const result = await manager.waitForAgentEvent(agentId);
    await manager.flush();
    return result;
  };

  /** Starts a turn whose answer is held back, so a wait can begin while the turn still runs. */
  const sendHeld = async (agentId: string, prompt: string) => {
    let release!: () => void;
    claude.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const dispatch = await startAgentRun(manager, agentId, prompt, logger, {
      runOptions: { clientMessageId: randomUUID() },
    });
    if (dispatch.disposition === "turn_started") await dispatch.started;
    return { release };
  };

  const pendingWakes = () => wakes.filter((wake) => !wake.cancelled);
  /** Moves the clock to the pending wake and runs it, as the host's timer would. */
  const fireWake = () => {
    const wake = wakes.findLast((entry) => !entry.cancelled)!;
    wake.cancelled = true;
    clock.now = wake.at;
    wake.run();
  };
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

  return {
    pendingWakes,
    fireWake,
    settled,
    home,
    cwd,
    manager,
    timeline,
    claude,
    claudeB,
    rotation,
    logger,
    statuses,
    streamed,
    turnOutcomes,
    sendAndWait,
    sendHeld,
  };
}

describe("an agent whose turn fails at a usage limit", () => {
  it("finishes on the other login with one switch marker and never reads as failed", async () => {
    const harness = createHarness();
    const { manager, timeline, claude, claudeB } = harness;
    const agentId = randomUUID();
    await manager.createAgent({ provider: "claude", cwd: harness.cwd }, agentId, {});

    const result = await harness.sendAndWait(agentId, "Refactor the parser");

    expect(result.status).toBe("idle");
    expect(result.lastMessage).toBe("claude-b reply 1");
    expect(manager.getAgent(agentId)?.provider).toBe("claude-b");
    expect(claude.sessions[0]!.closed).toBe(true);
    expect(claudeB.sessions[0]!.prompts).toHaveLength(1);
    expect(claudeB.sessions[0]!.prompts[0]).toContain("Continue where you left off.");

    const rows = await timeline.readRows({ agentId });
    const markers = rows.filter((row) => row.item.type === "provider_switch");
    expect(markers).toHaveLength(1);
    expect(markers[0]!.item).toMatchObject({
      fromProvider: "claude",
      toProvider: "claude-b",
      cause: { kind: "usage_limit", window: "five_hour", resetsAt: RESETS_AT },
    });
    const assistantTexts = rows.flatMap((row) =>
      row.item.type === "assistant_message" ? [row.item.text] : [],
    );
    expect(assistantTexts).toEqual(["claude-b reply 1"]);

    expect(harness.statuses).not.toContain("error");
    expect(harness.turnOutcomes).toEqual(["completed"]);
    expect(harness.streamed.map((event) => event.type)).not.toContain("turn_failed");
    expect(harness.streamed.filter((event) => event.type === "turn_canceled")).toEqual([
      expect.objectContaining({ turnId: "claude-turn-1", nextTurnPending: true }),
    ]);
    expect(JSON.parse(readFileSync(holdsFilePath(harness.home), "utf-8")).holds).toEqual([
      { provider: "claude", until: RESETS_AT, window: "five_hour", source: "rotation" },
    ]);
  });

  it("keeps a wait that began before the limit following the agent to the other login", async () => {
    const harness = createHarness();
    const { manager } = harness;
    const agentId = randomUUID();
    await manager.createAgent({ provider: "claude", cwd: harness.cwd }, agentId, {});
    const { release } = await harness.sendHeld(agentId, "Refactor the parser");
    expect(manager.getAgent(agentId)?.lifecycle).toBe("running");

    let settled = false;
    const waiting = manager.waitForAgentEvent(agentId).then((result) => {
      settled = true;
      return result;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);
    release();

    const result = await waiting;
    expect(result.status).toBe("idle");
    expect(result.lastMessage).toBe("claude-b reply 1");
    expect(manager.getAgent(agentId)?.provider).toBe("claude-b");
    expect(harness.statuses).not.toContain("error");
  });

  it("is published as failed when rotation is turned off", async () => {
    const harness = createHarness();
    harness.rotation.dispose();
    const agentId = randomUUID();
    await harness.manager.createAgent({ provider: "claude", cwd: harness.cwd }, agentId, {});

    const result = await harness.sendAndWait(agentId, "Refactor the parser");

    expect(result.status).toBe("error");
    expect(harness.turnOutcomes).toEqual(["failed"]);
  });

  it("does not rotate again when the continued turn fails for another reason", async () => {
    const harness = createHarness();
    const { manager, timeline, claudeB } = harness;
    claudeB.answer = { kind: "error", error: "No conversation found" };
    const agentId = randomUUID();
    await manager.createAgent({ provider: "claude", cwd: harness.cwd }, agentId, {});

    const result = await harness.sendAndWait(agentId, "Refactor the parser");

    expect(result.status).toBe("error");
    expect(manager.getAgent(agentId)?.provider).toBe("claude-b");
    const rows = await timeline.readRows({ agentId });
    expect(rows.filter((row) => row.item.type === "provider_switch")).toHaveLength(1);
    expect(
      rows.flatMap((row) => (row.item.type === "assistant_message" ? [row.item.text] : [])),
    ).toEqual(["[System Error] No conversation found"]);
    expect(harness.turnOutcomes).toEqual(["failed"]);
    expect(harness.rotation.rotator.phaseOf(agentId)).toEqual({ phase: "idle" });
  });

  it("stops with the failure when the continued turn hits a limit too", async () => {
    const harness = createHarness();
    const { manager, timeline, claudeB } = harness;
    claudeB.answer = { kind: "usage_limit" };
    const agentId = randomUUID();
    await manager.createAgent({ provider: "claude", cwd: harness.cwd }, agentId, {});

    const result = await harness.sendAndWait(agentId, "Refactor the parser");

    expect(result.status).toBe("error");
    expect(manager.getAgent(agentId)?.provider).toBe("claude-b");
    const rows = await timeline.readRows({ agentId });
    expect(rows.filter((row) => row.item.type === "provider_switch")).toHaveLength(1);
    expect(harness.turnOutcomes).toEqual(["failed"]);
  });

  it("publishes the failure when the other login cannot be opened", async () => {
    const harness = createHarness();
    const { manager, timeline, claudeB } = harness;
    claudeB.createSession = async () => {
      throw new Error("claude-b is signed out");
    };
    const agentId = randomUUID();
    await manager.createAgent({ provider: "claude", cwd: harness.cwd }, agentId, {});

    const result = await harness.sendAndWait(agentId, "Refactor the parser");

    expect(result.status).toBe("error");
    expect(manager.getAgent(agentId)?.provider).toBe("claude");
    const rows = await timeline.readRows({ agentId });
    expect(rows.filter((row) => row.item.type === "provider_switch")).toEqual([]);
    expect(
      rows.flatMap((row) => (row.item.type === "assistant_message" ? [row.item.text] : [])),
    ).toEqual([
      `[System Error] ${LIMIT_ERROR}\n\ncode: rate_limit\n\nCould not continue on Claude B: claude-b is signed out`,
    ]);
    expect(harness.turnOutcomes).toEqual(["failed"]);
  });
});

describe("an agent whose turn fails at a usage limit when no login has room", () => {
  async function startWaiting() {
    const harness = createHarness({ usageOfB: B_SPENT });
    const agentId = randomUUID();
    await harness.manager.createAgent({ provider: "claude", cwd: harness.cwd }, agentId, {});
    const dispatch = await startAgentRun(
      harness.manager,
      agentId,
      "Refactor the parser",
      harness.logger,
      {
        runOptions: { clientMessageId: randomUUID() },
      },
    );
    if (dispatch.disposition === "turn_started") await dispatch.started;
    await harness.settled();
    return { ...harness, agentId };
  }

  it("waits with one timeline line, is not in error, and tells no one the turn failed", async () => {
    const { manager, timeline, agentId, ...harness } = await startWaiting();

    expect(harness.rotation.rotator.phaseOf(agentId)).toMatchObject({
      phase: "waiting",
      on: "claude-b",
      until: "2026-12-19T20:01:00.000Z",
    });
    expect(harness.pendingWakes().map((wake) => wake.at.toISOString())).toEqual([
      "2026-12-19T20:01:00.000Z",
    ]);
    expect(manager.getAgent(agentId)?.lifecycle).toBe("idle");
    expect(manager.getAgent(agentId)?.pendingTurnClaim).toBe("takeover");
    expect(harness.statuses).not.toContain("error");
    expect(harness.turnOutcomes).toEqual([]);
    expect(harness.streamed.map((event) => event.type)).not.toContain("turn_failed");
    const rows = await timeline.readRows({ agentId });
    expect(rows.flatMap((row) => (row.item.type === "notification" ? [row.item] : []))).toEqual([
      {
        type: "notification",
        level: "info",
        message: "Waiting for usage reset at 20:00 on Claude B",
        cause: { kind: "usage_wait", resetsAt: B_RESETS_AT, account: "Claude B" },
      },
    ]);
    expect(JSON.parse(readFileSync(waitsFilePath(harness.home), "utf-8")).waits).toEqual([
      {
        agentId,
        provider: "claude-b",
        until: "2026-12-19T20:01:00.000Z",
        model: "claude-opus-5-5",
      },
    ]);
  });

  it("continues on the login that freed, without input, when the wait is over", async () => {
    const { manager, timeline, agentId, ...harness } = await startWaiting();

    harness.fireWake();

    await vi.waitFor(() => expect(harness.turnOutcomes).toEqual(["completed"]));
    await manager.flush();
    expect(manager.getAgent(agentId)?.lifecycle).toBe("idle");
    expect(await manager.getLastAssistantMessage(agentId)).toBe("claude-b reply 1");
    expect(manager.getAgent(agentId)?.provider).toBe("claude-b");
    expect(harness.claudeB.sessions[0]!.prompts[0]).toContain("Continue where you left off.");
    const rows = await timeline.readRows({ agentId });
    expect(rows.filter((row) => row.item.type === "provider_switch")).toHaveLength(1);
    expect(harness.statuses).not.toContain("error");
    expect(harness.turnOutcomes).toEqual(["completed"]);
    expect(harness.streamed.map((event) => event.type)).not.toContain("turn_failed");
    expect(JSON.parse(readFileSync(waitsFilePath(harness.home), "utf-8")).waits).toEqual([]);
  });

  it("continues with a plain turn when its own login is the one that freed", async () => {
    const harness = createHarness({
      usageOfB: [{ kind: "weekly", usedPercent: 100, resetsAt: "2026-12-24T18:00:00.000Z" }],
    });
    const { manager, timeline, claude } = harness;
    const agentId = randomUUID();
    await manager.createAgent({ provider: "claude", cwd: harness.cwd }, agentId, {});
    const dispatch = await startAgentRun(manager, agentId, "Refactor the parser", harness.logger, {
      runOptions: { clientMessageId: randomUUID() },
    });
    if (dispatch.disposition === "turn_started") await dispatch.started;
    await harness.settled();
    expect(harness.rotation.rotator.phaseOf(agentId)).toMatchObject({
      phase: "waiting",
      on: "claude",
      until: "2026-12-19T21:21:00.000Z",
    });
    claude.answer = { kind: "reply" };

    harness.fireWake();

    await vi.waitFor(() => expect(harness.turnOutcomes).toEqual(["completed"]));
    await manager.flush();
    expect(await manager.getLastAssistantMessage(agentId)).toBe("claude reply 2");
    expect(manager.getAgent(agentId)?.provider).toBe("claude");
    expect(claude.sessions[0]!.prompts[1]).toContain("The limit has reset.");
    const rows = await timeline.readRows({ agentId });
    expect(rows.filter((row) => row.item.type === "provider_switch")).toEqual([]);
    expect(harness.turnOutcomes).toEqual(["completed"]);
  });

  it("ends the wait when the user sends a message, and sends nothing of its own", async () => {
    const { manager, agentId, claude, ...harness } = await startWaiting();
    claude.answer = { kind: "reply" };

    const result = await harness.sendAndWait(agentId, "Never mind, summarize instead");

    expect(result.lastMessage).toBe("claude reply 2");
    expect(harness.rotation.rotator.phaseOf(agentId)).toEqual({ phase: "idle" });
    expect(harness.pendingWakes()).toEqual([]);
    expect(manager.getAgent(agentId)?.provider).toBe("claude");
    expect(claude.sessions[0]!.prompts).toHaveLength(2);
    expect(claude.sessions[0]!.prompts[1]).toContain("Never mind, summarize instead");
    expect(harness.claudeB.sessions).toEqual([]);
    await harness.settled();
    expect(JSON.parse(readFileSync(waitsFilePath(harness.home), "utf-8")).waits).toEqual([]);
  });

  it("ends the wait when the user stops the agent, which then reads as idle", async () => {
    const { manager, agentId, ...harness } = await startWaiting();

    const cancellation = await manager.cancelAgentRun(agentId);

    expect(cancellation.status).toBe("settled");
    expect(harness.rotation.rotator.phaseOf(agentId)).toEqual({ phase: "idle" });
    expect(harness.pendingWakes()).toEqual([]);
    expect(manager.getAgent(agentId)?.pendingTurnClaim).toBeNull();
    expect(manager.getAgent(agentId)?.lifecycle).toBe("idle");
    expect(harness.claudeB.sessions).toEqual([]);
  });
});
