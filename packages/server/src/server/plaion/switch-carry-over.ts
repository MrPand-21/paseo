import type { Logger } from "pino";
import type {
  AgentClient,
  AgentLaunchContext,
  AgentPersistenceHandle,
  AgentProvider,
  AgentSession,
  AgentSessionConfig,
  AgentTimelineItem,
} from "../agent/agent-sdk-types.js";
import { claudeConfigDir } from "../agent/providers/claude/project-dir.js";
import { transferClaudeSession } from "./session-transfer.js";

/** What a provider switch hands the target: the conversation itself, or a summary of it. */
export type SwitchCarryOver =
  | { kind: "native-resume"; handle: AgentPersistenceHandle }
  | { kind: "summary" };

// Claude Code refuses to resume a conversation another account started unless this is set.
const TRANSFERRED_SESSION_ENV = { CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: "1" };

const NATIVE_RESUME_ADAPTER = "claude";

export interface SwitchTargetInput {
  fromProvider: AgentProvider;
  toProvider: AgentProvider;
  adapterOf: (provider: AgentProvider) => AgentProvider;
  sourceClient: AgentClient | undefined;
  targetClient: AgentClient;
  fromPersistence: AgentPersistenceHandle | null;
  cwd: string;
  /** The agent's own launch env, which both its source and its target session start with. */
  launchEnv: Record<string, string> | undefined;
  config: AgentSessionConfig;
  launchContext: AgentLaunchContext;
  logger: Logger;
}

export interface OpenedSwitchTarget {
  session: AgentSession;
  carryOver: SwitchCarryOver;
  /** The summary attachment the first prompt still needs: none when the conversation itself came along. */
  summaryAttachment<T>(attachment: T | null): T | null;
  /** The launch env to save on the agent, so later relaunches of a transferred session keep its flag. */
  launchEnv: Record<string, string> | undefined;
}

export async function openSwitchTarget(input: SwitchTargetInput): Promise<OpenedSwitchTarget> {
  const carryOver = await decideSwitchCarryOver(input);
  if (carryOver.kind === "native-resume") {
    try {
      const session = await input.targetClient.resumeSession(carryOver.handle, input.config, {
        ...input.launchContext,
        env: { ...input.launchContext.env, ...TRANSFERRED_SESSION_ENV },
      });
      return {
        session,
        carryOver,
        summaryAttachment: () => null,
        launchEnv: { ...input.launchEnv, ...TRANSFERRED_SESSION_ENV },
      };
    } catch (err) {
      input.logger.warn(
        { err, fromProvider: input.fromProvider, toProvider: input.toProvider },
        "Provider switch could not resume the transferred session; switching with a summary",
      );
    }
  }
  return {
    session: await input.targetClient.createSession(input.config, input.launchContext),
    carryOver: { kind: "summary" },
    summaryAttachment: (attachment) => attachment,
    launchEnv: input.launchEnv,
  };
}

export async function decideSwitchCarryOver(
  input: Omit<SwitchTargetInput, "config">,
): Promise<SwitchCarryOver> {
  const sessionId = input.fromPersistence?.sessionId;
  if (!input.fromPersistence || !sessionId) return { kind: "summary" };
  if (
    input.adapterOf(input.fromProvider) !== NATIVE_RESUME_ADAPTER ||
    input.adapterOf(input.toProvider) !== NATIVE_RESUME_ADAPTER
  ) {
    return { kind: "summary" };
  }
  const log = input.logger.child({
    fromProvider: input.fromProvider,
    toProvider: input.toProvider,
    sessionId,
  });
  try {
    const sourceConfigDir = await configDirOf(input.sourceClient, input.launchEnv);
    const targetConfigDir = await configDirOf(input.targetClient, input.launchContext.env);
    if (!sourceConfigDir || !targetConfigDir) {
      log.warn("Provider switch found no Claude config dir; switching with a summary");
      return { kind: "summary" };
    }
    const transfer = await transferClaudeSession({
      sourceConfigDir,
      targetConfigDir,
      cwd: input.cwd,
      sessionId,
    });
    if (transfer.kind === "missing") {
      log.warn({ reason: transfer.reason }, "Provider switch found no session to transfer");
      return { kind: "summary" };
    }
    log.info({ files: transfer.files }, "Provider switch transferred the session");
    return {
      kind: "native-resume",
      handle: { ...input.fromPersistence, provider: input.toProvider },
    };
  } catch (err) {
    log.warn({ err }, "Provider switch could not transfer the session; switching with a summary");
    return { kind: "summary" };
  }
}

/** A switch marker whose two sides name one native session records a native resume. */
export function switchKeptNativeSession(item: AgentTimelineItem | undefined): boolean {
  return (
    item?.type === "provider_switch" &&
    typeof item.fromSessionId === "string" &&
    item.fromSessionId === item.toSessionId
  );
}

async function configDirOf(
  client: AgentClient | undefined,
  launchEnv: Record<string, string> | undefined,
): Promise<string | null> {
  const launch = await client?.resolveUsageLaunch?.();
  if (!launch) return null;
  return claudeConfigDir({ ...launch.env, ...launchEnv });
}
