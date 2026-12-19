import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import type { AgentManager } from "../../agent/agent-manager.js";
import { startProviderSwitchTurn } from "../../agent/provider-switch-turn.js";
import { createHoldStore, holdsFilePath } from "./holds.js";
import { DEFAULT_CAP_PERCENT } from "./policy.js";
import { createRotator, type Rotator, type RotatorDeps, type RotationAccount } from "./rotator.js";
import { toUsageWindows } from "./usage.js";

export interface ProviderRotationWiring {
  agentManager: AgentManager;
  logger: Logger;
  paseoHome: string;
  /** `agents.rotation` as saved now, so an edit applies to the next limit without a restart. */
  settings: () => Promise<{ enabled?: boolean; exclude?: readonly string[] } | undefined>;
  accounts: () => RotationAccount[];
  usage: RotatorDeps["usage"];
  now?: () => Date;
  timeZone?: string;
}

/**
 * Moves an agent whose turn fails at a usage limit to another login of its provider and continues
 * it there. Returns the rotator and a function that unhooks it.
 */
export function wireProviderRotation(wiring: ProviderRotationWiring): {
  rotator: Rotator;
  dispose: () => void;
} {
  const { agentManager } = wiring;
  const logger = wiring.logger.child({ module: "provider-rotation" });
  const rotator = createRotator({
    logger,
    now: wiring.now ?? (() => new Date()),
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
    holds: createHoldStore({
      file: holdsFilePath(wiring.paseoHome),
      onUnreadable: (error) =>
        logger.warn({ err: error }, "Rotation holds file is unreadable; starting with no holds"),
    }),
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
      const agent = agentManager.getAgent(agentId);
      if (!agent) throw new Error(`Agent ${agentId} is gone`);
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
    publishFailure: (agentId, event, notice) =>
      agentManager.publishAbsorbedTurnFailure(agentId, event, notice),
  });

  agentManager.setTurnFailureHook((turn) => rotator.onTurnFailed(turn));
  const stopUsage = agentManager.onUsageObserved((agentId, observation) =>
    rotator.observeUsage(agentId, toUsageWindows(observation.windows)),
  );
  const stopEvents = agentManager.subscribe(
    (event) => {
      if (event.type === "agent_removed") {
        rotator.forget(event.agentId);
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
    dispose: () => {
      agentManager.setTurnFailureHook(null);
      stopUsage();
      stopEvents();
    },
  };
}
