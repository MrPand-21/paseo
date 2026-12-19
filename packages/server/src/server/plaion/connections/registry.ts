import type {
  PlaionConnection,
  PlaionConnectionsListRequest,
  PlaionConnectionType,
} from "@getpaseo/protocol/plaion/connections";
import type { SessionOutboundMessage } from "../../messages.js";

/**
 * Plaion fork: the outside channels this host can link. Each type is one row of the table below,
 * so adding a channel adds a row and no branch.
 */

export type ConnectionState = Pick<PlaionConnection, "status" | "detail">;

export interface ConnectionTypeDefinition {
  type: PlaionConnectionType;
  label: string;
  readState(): ConnectionState;
}

export type ConnectionsListResponse = Extract<
  SessionOutboundMessage,
  { type: "plaion.connections.list.response" }
>;

const CONNECTION_TYPES: readonly ConnectionTypeDefinition[] = [
  // No transport yet, so WhatsApp cannot be linked.
  { type: "whatsapp", label: "WhatsApp", readState: () => ({ status: "not_linked" }) },
];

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
