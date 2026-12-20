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

export interface StartedAgent {
  id: string;
  title: string;
  /** The account the new agent runs on, as the app names it. */
  account: string;
}

export interface ChatProject {
  id: string;
  name: string;
  cwd: string;
}

/** Where a new agent starts: beside an agent, with its model and mode, or in a project. */
export type StartTarget = { likeAgentId: string } | { projectId: string };

/** What git says about an agent's folder. `ahead` is null when the branch has no upstream. */
export interface WorkState {
  branch: string;
  ahead: number | null;
  uncommitted: number;
}

/** The part of the daemon the chat drives. */
export interface AgentPort {
  list(): ChatAgent[];
  /** The host's projects, most recently used first. */
  projects(): Promise<ChatProject[]>;
  send(agentId: string, text: string): Promise<void>;
  /** Starts a new agent on the freest account. It must ask the owner before it pushes. */
  start(target: StartTarget, prompt: string): Promise<StartedAgent>;
  /** Read from git, for an agent started from a chat. Null for any other agent or folder. */
  workState(agentId: string): Promise<WorkState | null>;
  answerPermission(agentId: string, requestId: string, allow: boolean): Promise<void>;
  lastReply(agentId: string): Promise<string | null>;
}

export type AgentEvent =
  | { kind: "turn_completed"; agentId: string; durationMs?: number }
  | { kind: "turn_failed"; agentId: string; error: string }
  | {
      kind: "permission_requested";
      agentId: string;
      requestId: string;
      summary: string;
      /** The command, when the request is to push or publish. */
      push?: string;
    };

export type ChatCommand =
  | { kind: "help" }
  | { kind: "agents" }
  | { kind: "use"; index: number }
  | { kind: "answer"; allow: boolean }
  | { kind: "projects" }
  | { kind: "new"; text: string; project?: string }
  | { kind: "updates"; minutes: number | null }
  | { kind: "prompt"; text: string };

const WORDS: Record<string, ChatCommand> = {
  help: { kind: "help" },
  "?": { kind: "help" },
  agents: { kind: "agents" },
  status: { kind: "agents" },
  list: { kind: "agents" },
  projects: { kind: "projects" },
  yes: { kind: "answer", allow: true },
  y: { kind: "answer", allow: true },
  allow: { kind: "answer", allow: true },
  no: { kind: "answer", allow: false },
  n: { kind: "answer", allow: false },
  deny: { kind: "answer", allow: false },
  updates: { kind: "updates", minutes: null },
};

export function parseCommand(text: string): ChatCommand {
  const trimmed = text.trim();
  const word = WORDS[trimmed.toLowerCase()];
  if (word) return word;
  const use = /^(?:use\s+)?(\d{1,2})$/i.exec(trimmed);
  if (use) return { kind: "use", index: Number(use[1]) };
  const updates = /^updates\s+(off|\d{1,4})$/i.exec(trimmed);
  if (updates) {
    const value = updates[1] ?? "off";
    return { kind: "updates", minutes: value.toLowerCase() === "off" ? 0 : Number(value) };
  }
  const fresh = /^new[:\s]+(?:@(\S+)(?:\s+|$))?([\s\S]*)$/i.exec(trimmed);
  if (fresh && (fresh[1] || fresh[2])) {
    const task = (fresh[2] ?? "").trim();
    return fresh[1] ? { kind: "new", text: task, project: fresh[1] } : { kind: "new", text: task };
  }
  return { kind: "prompt", text: trimmed };
}

const LIST_SIZE = 9;
const PROJECT_LIST_SIZE = 20;
const REPLY_LIMIT = 3500;
const DIGEST_LINE_CHARS = 200;
/** A turn shorter than this is a quick exchange, not an update worth a message. */
export const BIG_TURN_MS = 60_000;
export const DEFAULT_UPDATES_MINUTES = 30;

export const HELP_TEXT = [
  "*agents* lists your agents.",
  "A number picks one.",
  "Anything else goes to the agent you picked.",
  "*projects* lists your projects.",
  "*new @project* followed by a task starts an agent in that project. Without a project it starts beside the picked agent, or in the project used last.",
  "*yes* or *no* answers what an agent asks. An agent started here asks before it pushes.",
  "*updates 30* sends a summary of other agents every 30 minutes; *updates off* stops it.",
].join("\n");

/** WhatsApp shows `*bold*`, where agents write `**bold**`. */
export function toWhatsAppText(markdown: string): string {
  const text = markdown.replace(/\*\*([^*\n]+)\*\*/g, "*$1*").trim();
  return text.length > REPLY_LIMIT ? `${text.slice(0, REPLY_LIMIT)}\n… (cut)` : text;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** One line a non-programmer can read: where the work is and whether it left the machine. */
export function workLine(state: WorkState): string {
  const pushed = state.ahead === 0 && state.uncommitted === 0;
  return [
    `Branch ${state.branch}`,
    state.ahead === null
      ? "not on the remote yet"
      : `${count(state.ahead, "commit", "commits")} ahead`,
    count(state.uncommitted, "uncommitted change", "uncommitted changes"),
    pushed ? "pushed" : "not pushed",
  ].join(" · ");
}

const squash = (name: string): string => name.toLowerCase().replace(/\s+/g, "");

/** A project by its number in the list, its name, or the only name that starts with the text. */
export function matchProject(projects: readonly ChatProject[], text: string): ChatProject[] {
  if (/^\d{1,2}$/.test(text)) {
    const byNumber = projects[Number(text) - 1];
    return byNumber ? [byNumber] : [];
  }
  const wanted = squash(text);
  const exact = projects.filter((project) => squash(project.name) === wanted);
  if (exact.length > 0) return exact;
  return projects.filter((project) => squash(project.name).startsWith(wanted));
}

function oneLine(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars)}…` : flat;
}

interface ChatState {
  selected: string | null;
  listed: string[];
  listedProjects: ChatProject[];
  pending: { agentId: string; requestId: string } | null;
}

/** What a reply is, when it is more than an answer to a message. */
export type ReplyKind = "summary_sent" | "question_asked";
/** What a message from the chat got done. */
export type ChatDeed = "question_answered" | "agent_started";

export interface WhatsAppChatOptions {
  updatesMinutes?: number;
  onUpdatesChange?: (minutes: number) => void;
  /** Hears what a message got done, for the bridge's activity record. */
  onDeed?: (deed: ChatDeed, agentTitle: string) => void;
  now?: () => number;
}

export class WhatsAppChat {
  private readonly chats = new Map<string, ChatState>();
  /** Finished work of agents nobody picked, waiting for the next summary. Newest per agent. */
  private readonly digest = new Map<string, string>();
  private updatesMinutes: number;
  private lastDigestAt: number;

  constructor(
    private readonly agents: AgentPort,
    private readonly reply: (chat: string, text: string, kind?: ReplyKind) => Promise<void>,
    private readonly options: WhatsAppChatOptions = {},
  ) {
    this.updatesMinutes = options.updatesMinutes ?? DEFAULT_UPDATES_MINUTES;
    this.lastDigestAt = this.now();
  }

  /** The chat that hears about agents even before it has written anything. */
  addChat(chat: string): void {
    this.stateOf(chat);
  }

  setUpdatesMinutes(minutes: number): void {
    this.updatesMinutes = minutes;
  }

  /** Every chat, with the agent it talks to. */
  pickedAgents(): { chat: string; agentTitle: string | null }[] {
    return [...this.chats].map(([chat, state]) => ({
      chat,
      agentTitle: state.selected ? this.titleOf(state.selected) : null,
    }));
  }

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
      case "projects":
        return this.reply(chat, await this.listProjects(state));
      case "new":
        return this.reply(chat, await this.startNew(state, command.text, command.project));
      case "updates":
        return this.reply(chat, this.setUpdates(command.minutes));
      case "prompt":
        return this.reply(chat, await this.prompt(state, command.text));
    }
  }

  async handleAgentEvent(event: AgentEvent): Promise<void> {
    const title = this.titleOf(event.agentId);
    if (event.kind === "turn_completed") {
      const last = await this.agents.lastReply(event.agentId);
      const picked = [...this.chats].filter(([, state]) => state.selected === event.agentId);
      if (picked.length > 0) {
        const work = await this.agents.workState(event.agentId).catch(() => null);
        const text = last ? toWhatsAppText(last) : `${title} finished.`;
        for (const [chat] of picked) {
          await this.reply(chat, work ? `${text}\n\n${workLine(work)}` : text);
        }
      }
      if (picked.length === 0 && (event.durationMs ?? 0) >= BIG_TURN_MS) {
        this.digest.set(
          event.agentId,
          `• *${title}* finished: ${last ? oneLine(last, DIGEST_LINE_CHARS) : "no reply"}`,
        );
      }
      return;
    }
    // A stopped agent or one waiting for an answer is told at once, picked or not.
    for (const [chat, state] of this.chats) {
      if (event.kind === "turn_failed") {
        await this.reply(chat, `${title} stopped: ${event.error}`);
      } else {
        state.pending = { agentId: event.agentId, requestId: event.requestId };
        await this.reply(
          chat,
          event.push
            ? `${title} wants to push: ${event.push}. Reply *yes* or *no*.`
            : `${title} asks: ${event.summary}\nReply *yes* or *no*.`,
          "question_asked",
        );
      }
    }
  }

  /** Sends the summary when one is due. The bridge calls this on a timer. */
  async tick(): Promise<void> {
    if (this.updatesMinutes <= 0 || this.digest.size === 0) return;
    if (this.now() - this.lastDigestAt < this.updatesMinutes * 60_000) return;
    const text = ["Updates", ...this.digest.values()].join("\n");
    this.digest.clear();
    this.lastDigestAt = this.now();
    for (const chat of this.chats.keys()) await this.reply(chat, text, "summary_sent");
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private stateOf(chat: string): ChatState {
    let state = this.chats.get(chat);
    if (!state) {
      state = { selected: null, listed: [], listedProjects: [], pending: null };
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
    this.digest.delete(agentId);
    return `Now talking to ${this.titleOf(agentId)}.`;
  }

  private async answer(state: ChatState, allow: boolean): Promise<string> {
    const pending = state.pending;
    if (!pending) return "Nothing is waiting for an answer.";
    state.pending = null;
    try {
      await this.agents.answerPermission(pending.agentId, pending.requestId, allow);
      this.options.onDeed?.("question_answered", this.titleOf(pending.agentId));
      return allow ? "Allowed." : "Denied.";
    } catch (error) {
      return `Could not answer: ${messageOf(error)}`;
    }
  }

  private async listProjects(state: ChatState): Promise<string> {
    const projects = (await this.agents.projects()).slice(0, PROJECT_LIST_SIZE);
    state.listedProjects = projects;
    if (projects.length === 0) return "No projects on this host yet.";
    const lines = projects.map((project, index) => `${index + 1}. ${project.name}`);
    return `${lines.join("\n")}\n\nStart work in one with *new @name* or *new @number* and the task.`;
  }

  /** The project named after `@`, or the reply that says why there is none. */
  private async findProject(state: ChatState, text: string): Promise<ChatProject | string> {
    // A number means the list the owner last saw, so a newer project cannot shift it.
    const numbered = /^\d{1,2}$/.test(text) && state.listedProjects.length > 0;
    const projects = numbered ? state.listedProjects : await this.agents.projects();
    const matches = matchProject(projects, text);
    if (matches.length === 1 && matches[0]) return matches[0];
    if (matches.length === 0) return `No project matches ${text}. Send *projects* to see the list.`;
    const names = matches.map((project) => `• ${project.name}`).join("\n");
    return `${text} matches more than one project:\n${names}\nWrite more of the name.`;
  }

  private async startNew(state: ChatState, text: string, named?: string): Promise<string> {
    try {
      let target: StartTarget;
      let place = "";
      if (named) {
        const project = await this.findProject(state, named);
        if (typeof project === "string") return project;
        if (!text) return `Write the task after @${named}.`;
        target = { projectId: project.id };
        place = ` in ${project.name}`;
      } else if (state.selected) {
        target = { likeAgentId: state.selected };
      } else {
        const [recent] = await this.agents.projects();
        if (!recent) return "No projects on this host yet.";
        target = { projectId: recent.id };
        place = ` in ${recent.name}`;
      }
      const started = await this.agents.start(target, text);
      this.options.onDeed?.("agent_started", started.title);
      state.selected = started.id;
      state.pending = null;
      return `Started ${started.title}${place} on ${started.account}. You are now talking to it.`;
    } catch (error) {
      return `Could not start: ${messageOf(error)}`;
    }
  }

  private setUpdates(minutes: number | null): string {
    if (minutes !== null) {
      this.updatesMinutes = minutes;
      this.lastDigestAt = this.now();
      this.options.onUpdatesChange?.(minutes);
    }
    return this.updatesMinutes > 0
      ? `Updates about other agents come every ${this.updatesMinutes} minutes. An agent that stops or asks something is reported at once.`
      : "Updates are off. An agent that stops or asks something is still reported at once.";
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
