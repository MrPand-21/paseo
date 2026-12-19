import { describe, expect, it } from "vitest";
import { PlaionConnectionsListResponseSchema } from "@getpaseo/protocol/plaion/connections";
import {
  answerConnectionsListRequest,
  listConnections,
  type ConnectionTypeDefinition,
} from "./registry.js";

const REQUEST = { type: "plaion.connections.list.request", requestId: "r1" } as const;

describe("connection registry", () => {
  it("lists WhatsApp as not linked", () => {
    expect(listConnections()).toEqual([
      { id: "whatsapp", type: "whatsapp", label: "WhatsApp", status: "not_linked" },
    ]);
  });

  it("reports each type's current state, read at the time of the request", () => {
    let state: ReturnType<ConnectionTypeDefinition["readState"]> = { status: "linking" };
    const types: ConnectionTypeDefinition[] = [
      { type: "whatsapp", label: "WhatsApp", readState: () => state },
    ];

    expect(listConnections(types)[0]).toMatchObject({ status: "linking" });

    state = { status: "error", detail: "The phone is offline" };
    expect(listConnections(types)[0]).toMatchObject({
      status: "error",
      detail: "The phone is offline",
    });
  });

  it("answers the list request with a response the protocol accepts", () => {
    const response = answerConnectionsListRequest(REQUEST);

    expect(response.payload.requestId).toBe("r1");
    expect(PlaionConnectionsListResponseSchema.parse(response)).toEqual(response);
  });
});
