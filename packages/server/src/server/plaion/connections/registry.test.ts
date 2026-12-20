import { describe, expect, it } from "vitest";
import { PlaionConnectionsListResponseSchema } from "@getpaseo/protocol/plaion/connections";
import {
  PlaionConnectionsActivityResponseSchema,
  PlaionConnectionsSendResponseSchema,
} from "@getpaseo/protocol/plaion/connections";
import {
  answerConnectionsActivityRequest,
  answerConnectionsListRequest,
  answerConnectionsSendRequest,
  answerConnectionsUpdateRequest,
  listConnections,
  type ConnectionTypeDefinition,
} from "./registry.js";
import type { WhatsAppBridge } from "./whatsapp/bridge.js";

function fakeBridge(overrides: Partial<WhatsAppBridge>): WhatsAppBridge {
  return overrides as WhatsAppBridge;
}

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

  it("answers the activity request with the bridge's events", () => {
    const events = [{ at: "2030-01-15T12:00:00.000Z", direction: "in", kind: "message_in" }];
    const response = answerConnectionsActivityRequest(
      { type: "plaion.connections.activity.request", requestId: "r2", connectionId: "whatsapp" },
      fakeBridge({ readActivity: () => events as ReturnType<WhatsAppBridge["readActivity"]> }),
    );

    expect(response.payload).toEqual({ requestId: "r2", events, error: null });
    expect(PlaionConnectionsActivityResponseSchema.parse(response)).toEqual(response);
  });

  it("says so when the host has no such connection", () => {
    const response = answerConnectionsActivityRequest(
      { type: "plaion.connections.activity.request", requestId: "r3", connectionId: "telegram" },
      fakeBridge({ readActivity: () => [] }),
    );

    expect(response.payload.error).toBe("This connection cannot be changed on this host");
  });

  it("passes a message from the app to the bridge and reports what went wrong", async () => {
    const sent: { text: string; to?: string }[] = [];
    const bridge = fakeBridge({
      sendFromApp: async (text, to) => {
        if (text === "fail") throw new Error("WhatsApp is reconnecting");
        sent.push({ text, to });
      },
    });
    const request = {
      type: "plaion.connections.send.request",
      requestId: "r4",
      connectionId: "whatsapp",
    } as const;

    const ok = await answerConnectionsSendRequest(
      { ...request, text: "Hello", to: "49222" },
      bridge,
    );
    expect(sent).toEqual([{ text: "Hello", to: "49222" }]);
    expect(ok.payload.error).toBeNull();
    expect(PlaionConnectionsSendResponseSchema.parse(ok)).toEqual(ok);

    const failed = await answerConnectionsSendRequest({ ...request, text: "fail" }, bridge);
    expect(failed.payload.error).toBe("WhatsApp is reconnecting");
  });

  it("passes a new updates interval to the bridge", async () => {
    const set: number[] = [];
    const response = await answerConnectionsUpdateRequest(
      {
        type: "plaion.connections.update.request",
        requestId: "r5",
        connectionId: "whatsapp",
        action: "set_updates",
        updatesMinutes: 15,
      },
      fakeBridge({ setUpdatesMinutes: async (minutes) => void set.push(minutes) }),
    );

    expect(set).toEqual([15]);
    expect(response.payload.error).toBeNull();
  });
});
