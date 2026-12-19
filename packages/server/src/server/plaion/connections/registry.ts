import type {
  PlaionConnection,
  PlaionConnectionAction,
  PlaionConnectionsListRequest,
  PlaionConnectionsUpdateRequest,
  PlaionConnectionType,
} from "@getpaseo/protocol/plaion/connections";
import type { SessionOutboundMessage } from "../../messages.js";
import type { WhatsAppBridge } from "./whatsapp/bridge.js";

/**
 * Plaion fork: the outside channels this host can link. Each type is one row of the table below,
 * so adding a channel adds a row and no branch.
 */

export type ConnectionState = Pick<PlaionConnection, "status" | "detail" | "qr" | "allowed">;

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
};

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
    if (request.connectionId !== "whatsapp" || !bridge) {
      throw new Error("This connection cannot be changed on this host");
    }
    await WHATSAPP_ACTIONS[request.action](bridge, request);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  return {
    type: "plaion.connections.update.response",
    payload: { requestId: request.requestId, connections: listConnections(), error },
  };
}
