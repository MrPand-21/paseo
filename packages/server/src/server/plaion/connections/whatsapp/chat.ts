/**
 * Plaion fork: what a WhatsApp chat can say to the host's agents, and what the agents say back.
 * It knows nothing of WhatsApp itself: it reads text from a chat and writes text to it.
 */

export interface ChatAgent {
  id: string;
  title: string;
  status: string;
  updatedAt: number;
}

/** The part of the daemon the chat drives. */
export interface AgentPort {
  list(): ChatAgent[];
  send(agentId: string, text: string): Promise<void>;
  answerPermission(agentId: string, requestId: string, allow: boolean): Promise<void>;
  lastReply(agentId: string): Promise<string | null>;
}

export type AgentEvent =
  | { kind: "turn_completed"; agentId: string }
  | { kind: "turn_failed"; agentId: string; error: string }
  | { kind: "permission_requested"; agentId: string; requestId: string; summary: string };

export type ChatCommand =
  | { kind: "help" }
  | { kind: "agents" }
  | { kind: "use"; index: number }
  | { kind: "answer"; allow: boolean }
  | { kind: "prompt"; text: string };

const WORDS: Record<string, ChatCommand> = {
  help: { kind: "help" },
  "?": { kind: "help" },
  agents: { kind: "agents" },
  status: { kind: "agents" },
  list: { kind: "agents" },
  yes: { kind: "answer", allow: true },
  y: { kind: "answer", allow: true },
  allow: { kind: "answer", allow: true },
  no: { kind: "answer", allow: false },
  n: { kind: "answer", allow: false },
  deny: { kind: "answer", allow: false },
};

export function parseCommand(text: string): ChatCommand {
  const trimmed = text.trim();
  const word = WORDS[trimmed.toLowerCase()];
  if (word) return word;
  const use = /^(?:use\s+)?(\d{1,2})$/i.exec(trimmed);
  if (use) return { kind: "use", index: Number(use[1]) };
  return { kind: "prompt", text: trimmed };
}

const LIST_SIZE = 9;
const REPLY_LIMIT = 3500;

export const HELP_TEXT = [
  "*agents* lists your agents.",
  "A number picks one.",
  "Anything else goes to the agent you picked.",
  "*yes* or *no* answers what it asks.",
].join("\n");

/** WhatsApp shows `*bold*`, where agents write `**bold**`. */
export function toWhatsAppText(markdown: string): string {
  const text = markdown.replace(/\*\*([^*\n]+)\*\*/g, "*$1*").trim();
  return text.length > REPLY_LIMIT ? `${text.slice(0, REPLY_LIMIT)}\n… (cut)` : text;
}

interface ChatState {
  selected: string | null;
  listed: string[];
  pending: { agentId: string; requestId: string } | null;
}

export class WhatsAppChat {
  private readonly chats = new Map<string, ChatState>();

  constructor(
    private readonly agents: AgentPort,
    private readonly reply: (chat: string, text: string) => Promise<void>,
  ) {}

  async handleMessage(chat: string, text: string): Promise<void> {
    const state = this.stateOf(chat);
    const command = parseCommand(text);
    switch (command.kind) {
      case "help":
        return this.reply(chat, HELP_TEXT);
      case "agents":
        return this.reply(chat, this.listAgents(state));
      case "use":
        return this.reply(chat, this.select(state, command.index));
      case "answer":
        return this.reply(chat, await this.answer(state, command.allow));
      case "prompt":
        return this.reply(chat, await this.prompt(state, command.text));
    }
  }

  async handleAgentEvent(event: AgentEvent): Promise<void> {
    for (const [chat, state] of this.chats) {
      if (state.selected !== event.agentId) continue;
      const title = this.titleOf(event.agentId);
      if (event.kind === "turn_completed") {
        const last = await this.agents.lastReply(event.agentId);
        await this.reply(chat, last ? toWhatsAppText(last) : `${title} finished.`);
      } else if (event.kind === "turn_failed") {
        await this.reply(chat, `${title} stopped: ${event.error}`);
      } else {
        state.pending = { agentId: event.agentId, requestId: event.requestId };
        await this.reply(chat, `${title} asks: ${event.summary}\nReply *yes* or *no*.`);
      }
    }
  }

  private stateOf(chat: string): ChatState {
    let state = this.chats.get(chat);
    if (!state) {
      state = { selected: null, listed: [], pending: null };
      this.chats.set(chat, state);
    }
    return state;
  }

  private titleOf(agentId: string): string {
    return this.agents.list().find((agent) => agent.id === agentId)?.title ?? "The agent";
  }

  private listAgents(state: ChatState): string {
    const agents = [...this.agents.list()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, LIST_SIZE);
    state.listed = agents.map((agent) => agent.id);
    if (agents.length === 0) return "No agents on this host yet.";
    const lines = agents.map((agent, index) => {
      const mark = agent.id === state.selected ? "→ " : "";
      return `${mark}${index + 1}. ${agent.title} · ${agent.status}`;
    });
    return `${lines.join("\n")}\n\nReply with a number to pick one.`;
  }

  private select(state: ChatState, index: number): string {
    if (state.listed.length === 0) this.listAgents(state);
    const agentId = state.listed[index - 1];
    if (!agentId) return `There is no agent ${index}. Send *agents* to see the list.`;
    state.selected = agentId;
    state.pending = null;
    return `Now talking to ${this.titleOf(agentId)}.`;
  }

  private async answer(state: ChatState, allow: boolean): Promise<string> {
    const pending = state.pending;
    if (!pending) return "Nothing is waiting for an answer.";
    state.pending = null;
    try {
      await this.agents.answerPermission(pending.agentId, pending.requestId, allow);
      return allow ? "Allowed." : "Denied.";
    } catch (error) {
      return `Could not answer: ${messageOf(error)}`;
    }
  }

  private async prompt(state: ChatState, text: string): Promise<string> {
    if (!text) return HELP_TEXT;
    if (!state.selected) return `Pick an agent first.\n\n${this.listAgents(state)}`;
    try {
      await this.agents.send(state.selected, text);
      return `Sent to ${this.titleOf(state.selected)}.`;
    } catch (error) {
      return `Could not send: ${messageOf(error)}`;
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
