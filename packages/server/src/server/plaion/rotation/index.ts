import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import { ensureAgentLoaded } from "../../agent/agent-loading.js";
import type { AgentManager } from "../../agent/agent-manager.js";
import { sendPreparedPromptToAgent } from "../../agent/agent-prompt.js";
import type { AgentStorage } from "../../agent/agent-storage.js";
import { startProviderSwitchTurn } from "../../agent/provider-switch-turn.js";
import { createHoldStore, holdsFilePath, type HoldStore } from "./holds.js";
import { DEFAULT_CAP_PERCENT } from "./policy.js";
import { createRotator, type Rotator, type RotatorDeps, type RotationAccount } from "./rotator.js";
import { toUsageWindows } from "./usage.js";
import { createWaitStore, waitsFilePath, type WaitStore } from "./waits.js";

// Node fires a timer set further ahead than this at once.
const LONGEST_TIMER_MS = 2 ** 31 - 1;

export interface ProviderRotationWiring {
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  logger: Logger;
  paseoHome: string;
  /** `agents.rotation` as saved now, so an edit applies to the next limit without a restart. */
  settings: () => Promise<{ enabled?: boolean; exclude?: readonly string[] } | undefined>;
  accounts: () => RotationAccount[];
  usage: RotatorDeps["usage"];
  now?: () => Date;
  timeZone?: string;
  /** Runs a wake at its time. Timers on the host's clock when left out. */
  schedule?: RotatorDeps["schedule"];
}

/**
 * Moves an agent whose turn fails at a usage limit to another login of its provider and continues
 * it there. Returns the rotator and a function that unhooks it.
 */
export function wireProviderRotation(wiring: ProviderRotationWiring): {
  rotator: Rotator;
  holds: HoldStore;
  waits: WaitStore;
  dispose: () => void;
} {
  const { agentManager, agentStorage } = wiring;
  const logger = wiring.logger.child({ module: "provider-rotation" });
  const now = wiring.now ?? (() => new Date());
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const schedule: RotatorDeps["schedule"] =
    wiring.schedule ??
    ((at, run) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = () => {
        if (timer) timers.delete(timer);
        const left = at.getTime() - now().getTime();
        if (left <= 0) return run();
        timer = setTimeout(tick, Math.min(left, LONGEST_TIMER_MS));
        timer.unref();
        timers.add(timer);
      };
      tick();
      return () => {
        if (timer) clearTimeout(timer);
      };
    });
  const holds = createHoldStore({
    file: holdsFilePath(wiring.paseoHome),
    onUnreadable: (error) =>
      logger.warn({ err: error }, "Rotation holds file is unreadable; starting with no holds"),
  });
  const waits = createWaitStore({
    file: waitsFilePath(wiring.paseoHome),
    onUnreadable: (error) =>
      logger.warn({ err: error }, "Rotation waits file is unreadable; starting with no waits"),
  });
  const load = (agentId: string) =>
    ensureAgentLoaded(agentId, { agentManager, agentStorage, logger });
  const rotator = createRotator({
    logger,
    now,
    timeZone: wiring.timeZone,
    settings: async () => {
      const saved = await wiring.settings();
      return {
        enabled: saved?.enabled !== false,
        exclude: saved?.exclude ?? [],
        capPercent: DEFAULT_CAP_PERCENT,
      };
    },
    accounts: wiring.accounts,
    usage: wiring.usage,
    holds,
    waits,
    schedule,
    agentProvider: async (agentId) => {
      const record = await agentStorage.get(agentId);
      if (!record || record.archivedAt) return null;
      return agentManager.getAgent(agentId)?.provider ?? record.provider;
    },
    announceWait: async (agentId, message, cause) => {
      await agentManager.appendTimelineItem(agentId, {
        type: "notification",
        level: "info",
        message,
        cause,
      });
    },
    backgroundCommands: (agentId) => {
      try {
        return agentManager
          .listAgentBackgroundWork(agentId)
          .flatMap((item) => item.command ?? item.description ?? []);
      } catch {
        return [];
      }
    },
    move: async ({ agentId, to, prompt, cause, onContinued }) => {
      const agent = await load(agentId);
      await startProviderSwitchTurn({
        agentManager,
        logger,
        agentId,
        providerSwitch: {
          provider: to,
          model: agent.config.model ?? null,
          modeId: agent.currentModeId ?? null,
          thinkingOptionId: agent.config.thinkingOptionId ?? null,
          ...(agent.config.providerOptions
            ? { providerOptions: agent.config.providerOptions }
            : {}),
        },
        prompt,
        messageId: randomUUID(),
        cause,
        beforeDispatch: async () => onContinued(),
      });
    },
    resume: async ({ agentId, prompt, onContinued }) => {
      await sendPreparedPromptToAgent({
        agentManager,
        agentStorage,
        logger,
        agentId,
        prompt,
        idleOnly: true,
        unarchive: false,
        runOptions: { clientMessageId: randomUUID() },
        beforeDispatch: async () => onContinued(),
      });
    },
    publishFailure: (agentId, event, notice) =>
      agentManager.publishAbsorbedTurnFailure(agentId, event, notice),
  });

  agentManager.setTurnFailureHook((turn) => rotator.onTurnFailed(turn));
  const stopUsage = agentManager.onUsageObserved((agentId, observation) =>
    rotator.observeUsage(agentId, toUsageWindows(observation.windows)),
  );
  const stopStops = agentManager.onStop((agentId) => rotator.onUserActed(agentId));
  const stopEvents = agentManager.subscribe(
    (event) => {
      if (event.type === "agent_removed") {
        rotator.forget(event.agentId);
      } else if (event.type === "agent_stream" && event.event.type === "turn_started") {
        // The turn a wake starts is already past its wait, so this is someone else's turn.
        rotator.onUserActed(event.agentId);
      } else if (
        event.type === "agent_stream" &&
        (event.event.type === "turn_completed" ||
          event.event.type === "turn_canceled" ||
          event.event.type === "turn_failed")
      ) {
        rotator.onTurnEnded(event.agentId);
      }
    },
    { replayState: false },
  );
  return {
    rotator,
    holds,
    waits,
    dispose: () => {
      agentManager.setTurnFailureHook(null);
      stopUsage();
      stopStops();
      stopEvents();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
  };
}
