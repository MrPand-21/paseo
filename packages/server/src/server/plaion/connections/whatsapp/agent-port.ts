import type { Logger } from "pino";
import type { AgentManager, AgentManagerEvent } from "../../../agent/agent-manager.js";
import { sendPromptToAgent, type SendDirectPromptParams } from "../../../agent/agent-prompt.js";
import type { AgentStorage } from "../../../agent/agent-storage.js";
import type { AgentPermissionRequest } from "../../../agent/agent-sdk-types.js";
import {
  formatProviderModel,
  type BoundCreateAgentCommand,
} from "../../../agent/create-agent/create.js";
import type { ProjectRegistry, WorkspaceRegistry } from "../../../workspace-registry.js";
import {
  guardedStartMode,
  isPushGuarded,
  outwardAction,
  shellCommandOf,
  SOURCE_LABEL,
  WHATSAPP_SOURCE,
} from "../../push-guard.js";
import type { AgentEvent, AgentPort, ChatProject } from "./chat.js";
import { readWorkState } from "./work-state.js";

/** Plaion fork: the daemon's agents, as the WhatsApp chat sees them. */

const SUMMARY_LIMIT = 300;
const TITLE_LIMIT = 60;
const DEFAULT_LOGIN = "claude";

/** Added to the first prompt of an agent started from a chat. Later prompts go as written. */
export const REPORT_INSTRUCTION =
  "When you finish, end your reply with a short summary for someone who does not program: what changed, what to check, and what is left. Use plain words, and no file names or code.";

export interface AgentPortDeps {
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  /** Null until the daemon accepts agent messages. */
  agentMessages: () => SendDirectPromptParams["agentMessages"] | null;
  createAgent: BoundCreateAgentCommand;
  /** The login a new agent should start on, given the one it would otherwise use. */
  pickAccount: (preferred: string, model: string | null) => Promise<string>;
  accountLabel: (provider: string) => string;
  projectRegistry: Pick<ProjectRegistry, "list" | "get">;
  workspaceRegistry: Pick<WorkspaceRegistry, "listAll">;
  /** The login a provider derives from, and the mode the app starts its new agents in. */
  providerInfo: (provider: string) => { base: string; defaultModeId?: string | null };
  readWorkState?: typeof readWorkState;
  logger: Logger;
}

export function createAgentPort(deps: AgentPortDeps): AgentPort {
  const { agentManager, agentStorage, logger } = deps;
  return {
    list: () =>
      agentManager.listAgents().map((agent) => ({
        id: agent.id,
        title: agent.config.title?.trim() || "Untitled agent",
        status: agent.lifecycle,
        updatedAt: agent.updatedAt.getTime(),
      })),
    async send(agentId, text) {
      const agentMessages = deps.agentMessages();
      if (!agentMessages) throw new Error("The host is still starting");
      await sendPromptToAgent({
        agentMessages,
        agentManager,
        agentStorage,
        agentId,
        prompt: text,
        source: undefined,
        activeTurnBehavior: "steer",
        logger,
      });
    },
    async projects() {
      const [projects, workspaces, usedAt] = await Promise.all([
        deps.projectRegistry.list(),
        deps.workspaceRegistry.listAll(),
        agentStorage.lastUserMessageAtByWorkspace(),
      ]);
      const lastUsed = new Map<string, string>();
      for (const workspace of workspaces) {
        const at = usedAt.get(workspace.workspaceId);
        if (!workspace.projectId || !at) continue;
        if (at > (lastUsed.get(workspace.projectId) ?? "")) lastUsed.set(workspace.projectId, at);
      }
      const recency = (id: string, fallback: string) => lastUsed.get(id) ?? `0${fallback}`;
      return projects
        .filter((project) => !project.archivedAt)
        .sort((a, b) =>
          recency(b.projectId, b.updatedAt).localeCompare(recency(a.projectId, a.updatedAt)),
        )
        .map(
          (project): ChatProject => ({
            id: project.projectId,
            name: project.customName?.trim() || project.displayName,
            cwd: project.rootPath,
          }),
        );
    },
    async start(target, prompt) {
      const place = await resolveStartPlace(deps, target);
      const provider = await deps.pickAccount(place.provider, place.model);
      const info = deps.providerInfo(provider);
      const mode = guardedStartMode(info.base, place.mode ?? info.defaultModeId ?? undefined);
      const flat = prompt.replace(/\s+/g, " ").trim();
      const title = flat.length > TITLE_LIMIT ? `${flat.slice(0, TITLE_LIMIT)}…` : flat;
      const created = await deps.createAgent({
        kind: "mcp",
        provider: formatProviderModel(provider, place.model),
        title,
        initialPrompt: `${prompt}\n\n${REPORT_INSTRUCTION}`,
        cwd: place.cwd,
        ...(place.workspaceId ? { workspaceId: place.workspaceId } : {}),
        ...(mode ? { mode } : {}),
        ...(place.thinking ? { thinking: place.thinking } : {}),
        labels: { [SOURCE_LABEL]: WHATSAPP_SOURCE },
        subscribe: false,
        promptFailure: "throw",
      });
      return { id: created.snapshot.id, title, account: deps.accountLabel(provider) };
    },
    async workState(agentId) {
      const agent = agentManager.getAgent(agentId);
      if (!agent || !isPushGuarded(agent.labels)) return null;
      return (deps.readWorkState ?? readWorkState)(agent.cwd);
    },
    async answerPermission(agentId, requestId, allow) {
      await agentManager.respondToPermission(
        agentId,
        requestId,
        allow ? { behavior: "allow" } : { behavior: "deny", message: "Denied from WhatsApp" },
      );
    },
    lastReply: (agentId) => agentManager.getLastAssistantMessage(agentId),
  };
}

interface StartPlace {
  cwd: string;
  workspaceId?: string;
  provider: string;
  model: string | null;
  mode?: string;
  thinking?: string;
}

/** Beside an agent, everything is copied from it. In a project, the host's defaults apply. */
async function resolveStartPlace(
  deps: AgentPortDeps,
  target: Parameters<AgentPort["start"]>[0],
): Promise<StartPlace> {
  if ("projectId" in target) {
    const project = await deps.projectRegistry.get(target.projectId);
    if (!project || project.archivedAt) throw new Error("That project is no longer on this host");
    return { cwd: project.rootPath, provider: DEFAULT_LOGIN, model: null };
  }
  const like = deps.agentManager.getAgent(target.likeAgentId);
  if (!like) throw new Error("The picked agent is no longer on this host");
  return {
    cwd: like.cwd,
    ...(like.workspaceId ? { workspaceId: like.workspaceId } : {}),
    provider: like.provider,
    model: like.config.model ?? null,
    ...(like.currentModeId ? { mode: like.currentModeId } : {}),
    ...(like.config.thinkingOptionId ? { thinking: like.config.thinkingOptionId } : {}),
  };
}

function oneLine(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars)}…` : flat;
}

export function summarizePermission(request: AgentPermissionRequest): string {
  const head = request.title?.trim() || request.name;
  const summary = request.description ? `${head}: ${request.description.trim()}` : head;
  return summary.length > SUMMARY_LIMIT ? `${summary.slice(0, SUMMARY_LIMIT)}…` : summary;
}

/**
 * Reads the agent events worth a WhatsApp message; everything else is null. It remembers when
 * each turn started, so a finished turn carries how long it ran.
 */
export function createAgentEventReader(
  now: () => number = Date.now,
): (event: AgentManagerEvent) => AgentEvent | null {
  const startedAt = new Map<string, number>();
  return (event) => {
    if (event.type === "agent_removed") startedAt.delete(event.agentId);
    if (event.type !== "agent_stream") return null;
    if (event.event.type === "turn_started") {
      if (!startedAt.has(event.agentId)) startedAt.set(event.agentId, now());
      return null;
    }
    const read = toAgentEvent(event);
    if (read?.kind === "turn_completed") {
      const started = startedAt.get(event.agentId);
      startedAt.delete(event.agentId);
      return started === undefined ? read : { ...read, durationMs: now() - started };
    }
    if (read?.kind === "turn_failed") startedAt.delete(event.agentId);
    return read;
  };
}

/** One agent event as the chat reads it, without the turn's duration. */
export function toAgentEvent(event: AgentManagerEvent): AgentEvent | null {
  if (event.type !== "agent_stream") return null;
  const { agentId, event: stream } = event;
  switch (stream.type) {
    case "turn_completed":
      return stream.nextTurnPending ? null : { kind: "turn_completed", agentId };
    case "turn_failed":
      return { kind: "turn_failed", agentId, error: stream.error };
    case "permission_requested": {
      const command = shellCommandOf(stream.request);
      return {
        kind: "permission_requested",
        agentId,
        requestId: stream.request.id,
        summary: summarizePermission(stream.request),
        ...(command && outwardAction(command) ? { push: oneLine(command, SUMMARY_LIMIT) } : {}),
      };
    }
    default:
      return null;
  }
}
