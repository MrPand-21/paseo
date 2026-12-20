import type {
  PlaionConnection,
  PlaionConnectionAction,
  PlaionConnectionsActivityRequest,
  PlaionConnectionsListRequest,
  PlaionConnectionsSendRequest,
  PlaionConnectionsUpdateRequest,
  PlaionConnectionType,
} from "@getpaseo/protocol/plaion/connections";
import type { SessionOutboundMessage } from "../../messages.js";
import type { WhatsAppBridge } from "./whatsapp/bridge.js";

/**
 * Plaion fork: the outside channels this host can link. Each type is one row of the table below,
 * so adding a channel adds a row and no branch.
 */

export type ConnectionState = Omit<PlaionConnection, "id" | "type" | "label">;

export interface ConnectionTypeDefinition {
  type: PlaionConnectionType;
  label: string;
  readState(): ConnectionState;
}

export type ConnectionsListResponse = Extract<
  SessionOutboundMessage,
  { type: "plaion.connections.list.response" }
>;

export type ConnectionsUpdateResponse = Extract<
  SessionOutboundMessage,
  { type: "plaion.connections.update.response" }
>;

export type ConnectionsActivityResponse = Extract<
  SessionOutboundMessage,
  { type: "plaion.connections.activity.response" }
>;

export type ConnectionsSendResponse = Extract<
  SessionOutboundMessage,
  { type: "plaion.connections.send.response" }
>;

// The daemon makes the bridge once it can reach its agents; until then WhatsApp reads as not linked.
let whatsapp: WhatsAppBridge | null = null;

export function setWhatsAppBridge(bridge: WhatsAppBridge | null): void {
  whatsapp = bridge;
}

const CONNECTION_TYPES: readonly ConnectionTypeDefinition[] = [
  {
    type: "whatsapp",
    label: "WhatsApp",
    readState: () => whatsapp?.readState() ?? { status: "not_linked" },
  },
];

const WHATSAPP_ACTIONS: Record<
  PlaionConnectionAction,
  (bridge: WhatsAppBridge, request: PlaionConnectionsUpdateRequest) => Promise<void>
> = {
  link: (bridge) => bridge.link(),
  unlink: (bridge) => bridge.unlink(),
  set_allowed: (bridge, request) => bridge.setAllowed(request.allowed ?? []),
  set_updates: (bridge, request) => bridge.setUpdatesMinutes(request.updatesMinutes ?? 0),
};

const NOT_HERE = "This connection cannot be changed on this host";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A host links at most one connection of each type, so the type is the connection's id. */
export function listConnections(
  types: readonly ConnectionTypeDefinition[] = CONNECTION_TYPES,
): PlaionConnection[] {
  return types.map(({ type, label, readState }) => ({ id: type, type, label, ...readState() }));
}

export function answerConnectionsListRequest(
  request: PlaionConnectionsListRequest,
  types?: readonly ConnectionTypeDefinition[],
): ConnectionsListResponse {
  return {
    type: "plaion.connections.list.response",
    payload: { requestId: request.requestId, connections: listConnections(types) },
  };
}

export async function answerConnectionsUpdateRequest(
  request: PlaionConnectionsUpdateRequest,
  bridge: WhatsAppBridge | null = whatsapp,
): Promise<ConnectionsUpdateResponse> {
  let error: string | null = null;
  try {
    if (request.connectionId !== "whatsapp" || !bridge) throw new Error(NOT_HERE);
    await WHATSAPP_ACTIONS[request.action](bridge, request);
  } catch (err) {
    error = errorMessage(err);
  }
  return {
    type: "plaion.connections.update.response",
    payload: { requestId: request.requestId, connections: listConnections(), error },
  };
}

export function answerConnectionsActivityRequest(
  request: PlaionConnectionsActivityRequest,
  bridge: WhatsAppBridge | null = whatsapp,
): ConnectionsActivityResponse {
  const known = request.connectionId === "whatsapp" ? bridge : null;
  return {
    type: "plaion.connections.activity.response",
    payload: {
      requestId: request.requestId,
      events: known?.readActivity() ?? [],
      error: known ? null : NOT_HERE,
    },
  };
}

export async function answerConnectionsSendRequest(
  request: PlaionConnectionsSendRequest,
  bridge: WhatsAppBridge | null = whatsapp,
): Promise<ConnectionsSendResponse> {
  let error: string | null = null;
  try {
    if (request.connectionId !== "whatsapp" || !bridge) throw new Error(NOT_HERE);
    await bridge.sendFromApp(request.text, request.to);
  } catch (err) {
    error = errorMessage(err);
  }
  return {
    type: "plaion.connections.send.response",
    payload: { requestId: request.requestId, connections: listConnections(), error },
  };
}
