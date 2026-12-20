import type {
  PlaionConnection,
  PlaionConnectionActivityEvent,
  PlaionConnectionActivityKind,
  PlaionConnectionCounters,
  PlaionConnectionStats,
  PlaionConnectionStatus,
} from "@getpaseo/protocol/plaion/connections";
import type { SettingsRowHintStatus } from "@/components/settings/row-header";
import type { StatusBadgeVariant } from "@/components/ui/status-badge";

/** The part of the daemon client Connections settings use. */
export interface ConnectionsClient {
  getLastServerInfoMessage(): {
    features?: { plaionConnections?: boolean } | null;
  } | null;
  listPlaionConnections(): Promise<{ connections: PlaionConnection[] }>;
  updatePlaionConnection(input: ConnectionUpdate): Promise<{
    connections: PlaionConnection[];
    error: string | null;
  }>;
  fetchPlaionConnectionActivity(input: { connectionId: string }): Promise<{
    events: PlaionConnectionActivityEvent[];
    error: string | null;
  }>;
  sendPlaionConnectionMessage(input: ConnectionMessage): Promise<{
    connections: PlaionConnection[];
    error: string | null;
  }>;
}

export interface ConnectionUpdate {
  connectionId: string;
  action: "link" | "unlink" | "set_allowed" | "set_updates";
  allowed?: string[];
  updatesMinutes?: number;
}

export interface ConnectionMessage {
  connectionId: string;
  text: string;
  /** An allowed number, digits only. Absent sends to the owner's own chat. */
  to?: string;
}

export type ActivityLoad =
  | { kind: "ready"; value: PlaionConnectionActivityEvent[] }
  | { kind: "error"; message: string };

// A code to scan changes every few seconds and the link completes on the phone, so the page asks
// again while a connection is linking.
const LINKING_POLL_MS = 2000;
// An open detail shows what the link is doing now, so the page asks again while one is open.
const WATCH_POLL_MS = 5000;

/** Numbers as the owner typed them, split on commas and line breaks. */
export function parseAllowedNumbers(text: string): string[] {
  return text
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function formatAllowedNumbers(allowed: readonly string[] | undefined): string {
  return (allowed ?? []).map((digits) => `+${digits}`).join(", ");
}

/** Where the model finds the host's client. The client changes as the host reconnects. */
export interface ConnectionsHost {
  getClient(): ConnectionsClient | null;
  subscribe(listener: () => void): () => void;
}

export type ConnectionsLoad =
  | { kind: "loading" }
  | { kind: "ready"; value: PlaionConnection[] }
  | { kind: "error"; message: string };

export type ConnectionsState =
  | { host: "offline" }
  | { host: "unsupported" }
  | { host: "online"; connections: ConnectionsLoad };

const STATUS_VIEW = {
  not_linked: { labelKey: "connections.status.notLinked", badge: "muted" },
  linking: { labelKey: "connections.status.linking", badge: "muted" },
  linked: { labelKey: "connections.status.linked", badge: "success" },
  error: { labelKey: "connections.status.error", badge: "error" },
} as const satisfies Record<
  PlaionConnectionStatus,
  { labelKey: string; badge: StatusBadgeVariant }
>;

export interface ConnectionRowView {
  statusLabelKey: (typeof STATUS_VIEW)[PlaionConnectionStatus]["labelKey"];
  badge: StatusBadgeVariant;
  hint: string | undefined;
  hintStatus: SettingsRowHintStatus | undefined;
}

/** How one connection reads as a settings row: its status pill and the line under its name. */
export function connectionRowView(connection: PlaionConnection): ConnectionRowView {
  const view = STATUS_VIEW[connection.status];
  return {
    statusLabelKey: view.labelKey,
    badge: view.badge,
    hint: connection.detail,
    hintStatus: connection.detail && connection.status === "error" ? "error" : undefined,
  };
}

const ACTIVITY_VIEW = {
  message_in: { labelKey: "connections.activity.kinds.messageIn" },
  sender_ignored: { labelKey: "connections.activity.kinds.senderIgnored" },
  question_answered: { labelKey: "connections.activity.kinds.questionAnswered" },
  agent_started: { labelKey: "connections.activity.kinds.agentStarted" },
  reply_out: { labelKey: "connections.activity.kinds.replyOut" },
  summary_sent: { labelKey: "connections.activity.kinds.summarySent" },
  question_asked: { labelKey: "connections.activity.kinds.questionAsked" },
  message_out: { labelKey: "connections.activity.kinds.messageOut" },
} as const satisfies Record<PlaionConnectionActivityKind, { labelKey: string }>;

export interface ActivityRowView {
  labelKey: (typeof ACTIVITY_VIEW)[PlaionConnectionActivityKind]["labelKey"];
  direction: PlaionConnectionActivityEvent["direction"];
  /** The line under the label: the agent, the words, or both. */
  detail: string | undefined;
  /** Set when the row stands for several events in a row. */
  count: number | undefined;
}

/** How one event reads as a row of the activity list. */
export function activityRowView(event: PlaionConnectionActivityEvent): ActivityRowView {
  const detail = [event.agentTitle, event.preview].filter(Boolean).join(" · ");
  return {
    labelKey: ACTIVITY_VIEW[event.kind].labelKey,
    direction: event.direction,
    detail: detail || undefined,
    count: event.count !== undefined && event.count > 1 ? event.count : undefined,
  };
}

/** A key per event that holds while the list is redrawn: events carry no id of their own. */
export function activityKeys(events: readonly PlaionConnectionActivityEvent[]): string[] {
  const seen = new Map<string, number>();
  return events.map((event) => {
    const base = `${event.at}|${event.kind}`;
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    return `${base}|${nth}`;
  });
}

const COUNT_ROWS = [
  { key: "messagesIn", labelKey: "connections.counts.messagesIn" },
  { key: "messagesOut", labelKey: "connections.counts.messagesOut" },
  { key: "agentsStarted", labelKey: "connections.counts.agentsStarted" },
  { key: "questionsAnswered", labelKey: "connections.counts.questionsAnswered" },
] as const satisfies readonly { key: keyof PlaionConnectionCounters; labelKey: string }[];

export interface CountRowView {
  key: keyof PlaionConnectionCounters;
  labelKey: (typeof COUNT_ROWS)[number]["labelKey"];
  today: number;
  total: number;
}

export function countRows(stats: PlaionConnectionStats): CountRowView[] {
  return COUNT_ROWS.map(({ key, labelKey }) => ({
    key,
    labelKey,
    today: stats.today[key],
    total: stats.total[key],
  }));
}

/** Changes whenever something new went through the connection, and only then. */
export function activitySignature(stats: PlaionConnectionStats | undefined): string {
  if (!stats) return "";
  return [stats.lastInAt, stats.lastOutAt, ...Object.values(stats.total)].join("|");
}

/** The picker value for the owner's chat with themselves. A number is its own value. */
export const OWN_CHAT = "own";

/** Where the app can send: the owner's own chat first, then each allowed number. */
export function sendTargets(connection: PlaionConnection): string[] {
  return [OWN_CHAT, ...(connection.allowed ?? [])];
}

const UPDATES_CHOICES = [0, 15, 30, 60, 120];

/** The intervals on offer, plus the current one when it was set from the chat to something else. */
export function updatesChoices(current: number | undefined): number[] {
  if (current === undefined || UPDATES_CHOICES.includes(current)) return UPDATES_CHOICES;
  return [...UPDATES_CHOICES, current].sort((a, b) => a - b);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const OFFLINE: ConnectionsState = { host: "offline" };
const UNSUPPORTED: ConnectionsState = { host: "unsupported" };

/**
 * One host's connections. The model asks the host for the list each time the host connects, and
 * only while something is subscribed.
 */
export function createConnectionsModel(host: ConnectionsHost) {
  let state: ConnectionsState = OFFLINE;
  let client: ConnectionsClient | null = null;
  let stopHost: (() => void) | null = null;
  let poll: ReturnType<typeof setTimeout> | null = null;
  let watchers = 0;
  const listeners = new Set<() => void>();

  const publish = (next: ConnectionsState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const stopPoll = () => {
    if (poll) clearTimeout(poll);
    poll = null;
  };

  const schedulePoll = (from: ConnectionsClient) => {
    stopPoll();
    if (state.host !== "online" || state.connections.kind === "loading") return;
    const { connections } = state;
    const linking =
      connections.kind === "ready" && connections.value.some((one) => one.status === "linking");
    if (linking) poll = setTimeout(() => load(from), LINKING_POLL_MS);
    else if (watchers > 0) poll = setTimeout(() => load(from), WATCH_POLL_MS);
  };

  const settle = (from: ConnectionsClient, connections: ConnectionsLoad) => {
    if (client !== from) return;
    // An answer that says nothing new keeps the state, so a quiet poll redraws nothing.
    const unchanged =
      state.host === "online" && JSON.stringify(state.connections) === JSON.stringify(connections);
    if (!unchanged) publish({ host: "online", connections });
    schedulePoll(from);
  };

  const load = (from: ConnectionsClient) => {
    from.listPlaionConnections().then(
      (payload) => settle(from, { kind: "ready", value: payload.connections }),
      (error: unknown) => settle(from, { kind: "error", message: errorMessage(error) }),
    );
  };

  const sync = () => {
    const candidate = host.getClient();
    // The runtime keeps a client across reconnects but clears server info until the handshake.
    const next = candidate?.getLastServerInfoMessage() ? candidate : null;
    if (next === client) return;
    client = next;
    stopPoll();
    if (!next) {
      publish(OFFLINE);
      return;
    }
    if (next.getLastServerInfoMessage()?.features?.plaionConnections !== true) {
      publish(UNSUPPORTED);
      return;
    }
    publish({ host: "online", connections: { kind: "loading" } });
    load(next);
  };

  return {
    getSnapshot: (): ConnectionsState => state,
    /** Resolves to what went wrong, or null. The list is refreshed either way. */
    async update(input: ConnectionUpdate): Promise<string | null> {
      const from = client;
      if (!from) return "This host is offline";
      try {
        const payload = await from.updatePlaionConnection(input);
        settle(from, { kind: "ready", value: payload.connections });
        return payload.error;
      } catch (error) {
        return errorMessage(error);
      }
    },
    /** Resolves to what went wrong, or null. The list is refreshed either way. */
    async send(input: ConnectionMessage): Promise<string | null> {
      const from = client;
      if (!from) return "This host is offline";
      try {
        const payload = await from.sendPlaionConnectionMessage(input);
        settle(from, { kind: "ready", value: payload.connections });
        return payload.error;
      } catch (error) {
        return errorMessage(error);
      }
    },
    async loadActivity(connectionId: string): Promise<ActivityLoad> {
      const from = client;
      if (!from) return { kind: "error", message: "This host is offline" };
      try {
        const payload = await from.fetchPlaionConnectionActivity({ connectionId });
        if (payload.error) return { kind: "error", message: payload.error };
        return { kind: "ready", value: payload.events };
      } catch (error) {
        return { kind: "error", message: errorMessage(error) };
      }
    },
    /** Keeps the list fresh while a detail is open. Returns how to stop. */
    watch(): () => void {
      watchers += 1;
      if (client && !poll) schedulePoll(client);
      return () => {
        watchers -= 1;
        if (client) schedulePoll(client);
      };
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (!stopHost) {
        stopHost = host.subscribe(sync);
        sync();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stopHost?.();
        stopHost = null;
        stopPoll();
        client = null;
        state = OFFLINE;
      };
    },
  };
}

export type ConnectionsModel = ReturnType<typeof createConnectionsModel>;
