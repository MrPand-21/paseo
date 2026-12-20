import type { Logger } from "pino";
import type { AgentManager, AgentManagerEvent } from "../../../agent/agent-manager.js";
import { sendPromptToAgent, type SendDirectPromptParams } from "../../../agent/agent-prompt.js";
import type { AgentStorage } from "../../../agent/agent-storage.js";
import type { AgentPermissionRequest } from "../../../agent/agent-sdk-types.js";
import {
  formatProviderModel,
  type BoundCreateAgentCommand,
} from "../../../agent/create-agent/create.js";
import type { AgentEvent, AgentPort } from "./chat.js";

/** Plaion fork: the daemon's agents, as the WhatsApp chat sees them. */

const SUMMARY_LIMIT = 300;
const TITLE_LIMIT = 60;

export interface AgentPortDeps {
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  /** Null until the daemon accepts agent messages. */
  agentMessages: () => SendDirectPromptParams["agentMessages"] | null;
  createAgent: BoundCreateAgentCommand;
  /** The login a new agent should start on, given the one it would otherwise use. */
  pickAccount: (preferred: string, model: string | null) => Promise<string>;
  accountLabel: (provider: string) => string;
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
    async start(likeAgentId, prompt) {
      const like = agentManager.getAgent(likeAgentId);
      if (!like) throw new Error("The picked agent is no longer on this host");
      const model = like.config.model ?? null;
      const provider = await deps.pickAccount(like.provider, model);
      const flat = prompt.replace(/\s+/g, " ").trim();
      const title = flat.length > TITLE_LIMIT ? `${flat.slice(0, TITLE_LIMIT)}…` : flat;
      const created = await deps.createAgent({
        kind: "mcp",
        provider: formatProviderModel(provider, model),
        title,
        initialPrompt: prompt,
        cwd: like.cwd,
        ...(like.workspaceId ? { workspaceId: like.workspaceId } : {}),
        ...(like.currentModeId ? { mode: like.currentModeId } : {}),
        ...(like.config.thinkingOptionId ? { thinking: like.config.thinkingOptionId } : {}),
        labels: { "plaion.source": "whatsapp" },
        subscribe: false,
        promptFailure: "throw",
      });
      return { id: created.snapshot.id, title, account: deps.accountLabel(provider) };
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
    case "permission_requested":
      return {
        kind: "permission_requested",
        agentId,
        requestId: stream.request.id,
        summary: summarizePermission(stream.request),
      };
    default:
      return null;
  }
}
