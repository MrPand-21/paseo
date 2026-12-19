import type { Logger } from "pino";
import type { AgentManager, AgentManagerEvent } from "../../../agent/agent-manager.js";
import { sendPromptToAgent, type SendDirectPromptParams } from "../../../agent/agent-prompt.js";
import type { AgentStorage } from "../../../agent/agent-storage.js";
import type { AgentPermissionRequest } from "../../../agent/agent-sdk-types.js";
import type { AgentEvent, AgentPort } from "./chat.js";

/** Plaion fork: the daemon's agents, as the WhatsApp chat sees them. */

const SUMMARY_LIMIT = 300;

export interface AgentPortDeps {
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  /** Null until the daemon accepts agent messages. */
  agentMessages: () => SendDirectPromptParams["agentMessages"] | null;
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

/** The agent events worth a WhatsApp message. Everything else is null. */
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
