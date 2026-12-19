import type {
  PlaionConnection,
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
  const listeners = new Set<() => void>();

  const publish = (next: ConnectionsState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const load = (from: ConnectionsClient) => {
    const settle = (connections: ConnectionsLoad) => {
      if (client === from) publish({ host: "online", connections });
    };
    from.listPlaionConnections().then(
      (payload) => settle({ kind: "ready", value: payload.connections }),
      (error: unknown) => settle({ kind: "error", message: errorMessage(error) }),
    );
  };

  const sync = () => {
    const candidate = host.getClient();
    // The runtime keeps a client across reconnects but clears server info until the handshake.
    const next = candidate?.getLastServerInfoMessage() ? candidate : null;
    if (next === client) return;
    client = next;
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
        client = null;
        state = OFFLINE;
      };
    },
  };
}

export type ConnectionsModel = ReturnType<typeof createConnectionsModel>;
