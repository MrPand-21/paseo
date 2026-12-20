import type { Logger } from "pino";
import type { AgentManager } from "../../agent/agent-manager.js";
import type { AgentStorage } from "../../agent/agent-storage.js";
import type { ProviderSnapshotManager } from "../../agent/provider-snapshot-manager.js";
import {
  MOCK_LOAD_TEST_PROVIDER_ID,
  MOCK_LOAD_TEST_USAGE_WINDOWS,
} from "../../agent/providers/mock-load-test-agent.js";
import { loadPersistedConfigAsync } from "../../persisted-config.js";
import type { PluginService } from "../../plugins/index.js";
import { wireProviderRotation } from "./index.js";
import type { RotatorDeps } from "./rotator.js";
import { setRotationSettingsHost, type RotationSettingsHost } from "./settings.js";
import { readingFromReports, toUsageWindows } from "./usage.js";

// A first usage fetch for a login nobody has looked at yet takes a few seconds. Waiting for it
// costs less than publishing a failure rotation could have absorbed.
const USAGE_WAIT_MS = 8000;
// Settings show the readings the daemon already has.
const SETTINGS_USAGE_WAIT_MS = 300;

export interface DaemonProviderRotation {
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  logger: Logger;
  paseoHome: string;
  providerSnapshotManager: ProviderSnapshotManager;
  pluginRuntime: Pick<PluginService, "resolveTargetUsageReports">;
  usageEnabled: () => boolean;
  /** Saves a change to `agents.rotation`. */
  updateSettings: RotationSettingsHost["update"];
}

/** Wires account rotation to the daemon's providers, usage reports and saved config. */
export interface DaemonRotationHandle {
  stop: () => void;
  /** The login a new agent should start on, given the one it would otherwise use. */
  pickStartAccount: (preferred: string, model: string | null) => Promise<string>;
  labelOf: (provider: string) => string;
}

export function wireDaemonProviderRotation(daemon: DaemonProviderRotation): DaemonRotationHandle {
  const { providerSnapshotManager, logger } = daemon;
  const baseOf = (provider: string): string =>
    providerSnapshotManager.getAgentManagerProviderState().providerDefinitions[provider]
      ?.derivedFromProviderId ?? provider;

  const settings = async () =>
    (await loadPersistedConfigAsync(daemon.paseoHome, logger)).agents?.rotation;
  const accounts = () =>
    Object.entries(
      providerSnapshotManager.getAgentManagerProviderState().providerDefinitions,
    ).flatMap(([provider, definition]) =>
      definition
        ? {
            provider,
            base: definition.derivedFromProviderId ?? provider,
            enabled: definition.enabled,
            label: providerSnapshotManager.getProviderLabel(provider),
          }
        : [],
    );
  const usageWithin =
    (maxWaitMs: number): RotatorDeps["usage"] =>
    async (targets) => {
      // The mock provider has no usage source; it reports a fixed low reading so rotation can be
      // driven end to end without a real login.
      if (targets.every((target) => baseOf(target.provider) === MOCK_LOAD_TEST_PROVIDER_ID)) {
        return targets.map(() => toUsageWindows(MOCK_LOAD_TEST_USAGE_WINDOWS));
      }
      if (!daemon.usageEnabled()) return targets.map(() => null);
      const scopes = targets.map((target) =>
        providerSnapshotManager
          .resolveTargetUsageScope({
            provider: target.provider,
            ...(target.model ? { model: target.model } : {}),
          })
          .catch((err: unknown) => {
            logger.warn({ err, provider: target.provider }, "Failed to resolve usage for rotation");
            return null;
          }),
      );
      const reports = await daemon.pluginRuntime.resolveTargetUsageReports(scopes, { maxWaitMs });
      return reports.map(readingFromReports);
    };

  const { rotator, holds, waits, dispose } = wireProviderRotation({
    agentManager: daemon.agentManager,
    agentStorage: daemon.agentStorage,
    logger,
    paseoHome: daemon.paseoHome,
    settings,
    accounts,
    usage: usageWithin(USAGE_WAIT_MS),
  });
  setRotationSettingsHost({
    now: () => new Date(),
    saved: settings,
    update: daemon.updateSettings,
    accounts,
    usage: usageWithin(SETTINGS_USAGE_WAIT_MS),
    holds,
    waits,
  });
  rotator.restore().catch((err: unknown) => {
    logger.warn({ err }, "Could not restore saved rotation waits");
  });
  return {
    stop: () => {
      setRotationSettingsHost(null);
      dispose();
    },
    pickStartAccount: (preferred, model) => rotator.pickStartAccount(preferred, model),
    labelOf: (provider) => rotator.labelOf(provider),
  };
}
