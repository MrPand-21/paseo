import { describe, expect, it, vi } from "vitest";
import type { PlaionConnection } from "@getpaseo/protocol/plaion/connections";
import { connectionRowView, createConnectionsModel, type ConnectionsClient } from "./model";

const WHATSAPP: PlaionConnection = {
  id: "whatsapp",
  type: "whatsapp",
  label: "WhatsApp",
  status: "not_linked",
};

class FakeClient implements ConnectionsClient {
  requests = 0;
  private settle: {
    resolve(value: { connections: PlaionConnection[] }): void;
    reject(error: Error): void;
  } | null = null;
  constructor(private readonly features: { plaionConnections?: boolean } | null) {}
  getLastServerInfoMessage() {
    return this.features ? { features: this.features } : null;
  }
  listPlaionConnections() {
    this.requests += 1;
    return new Promise<{ connections: PlaionConnection[] }>((resolve, reject) => {
      this.settle = { resolve, reject };
    });
  }
  updates: { connectionId: string; action: string }[] = [];
  updateResult: { connections: PlaionConnection[]; error: string | null } = {
    connections: [],
    error: null,
  };
  async updatePlaionConnection(input: { connectionId: string; action: string }) {
    this.updates.push(input);
    return this.updateResult;
  }
  async answer(connections: PlaionConnection[]) {
    this.settle?.resolve({ connections });
    await Promise.resolve();
  }
  async fail(message: string) {
    this.settle?.reject(new Error(message));
    await Promise.resolve();
  }
}

function setup(initial: FakeClient | null) {
  let client = initial;
  const hostListeners = new Set<() => void>();
  const model = createConnectionsModel({
    getClient: () => client,
    subscribe: (listener) => {
      hostListeners.add(listener);
      return () => hostListeners.delete(listener);
    },
  });
  let published = 0;
  const unsubscribe = model.subscribe(() => {
    published += 1;
  });
  return {
    model,
    unsubscribe,
    publishedCount: () => published,
    hostListenerCount: () => hostListeners.size,
    setClient(next: FakeClient | null) {
      client = next;
      for (const listener of hostListeners) listener();
    },
  };
}

describe("connections model", () => {
  it("is offline until the host has a client that finished its handshake", () => {
    expect(setup(null).model.getSnapshot()).toEqual({ host: "offline" });
    expect(setup(new FakeClient(null)).model.getSnapshot()).toEqual({ host: "offline" });
  });

  it("does not ask a host that lacks the feature", () => {
    const client = new FakeClient({});
    const { model } = setup(client);

    expect(model.getSnapshot()).toEqual({ host: "unsupported" });
    expect(client.requests).toBe(0);
  });

  it("loads the host's connections", async () => {
    const client = new FakeClient({ plaionConnections: true });
    const { model } = setup(client);
    expect(model.getSnapshot()).toEqual({ host: "online", connections: { kind: "loading" } });

    await client.answer([WHATSAPP]);

    expect(model.getSnapshot()).toEqual({
      host: "online",
      connections: { kind: "ready", value: [WHATSAPP] },
    });
  });

  it("applies a change's answer and reports what went wrong", async () => {
    const client = new FakeClient({ plaionConnections: true });
    const { model } = setup(client);
    await client.answer([]);
    const linked: PlaionConnection[] = [
      { id: "whatsapp", type: "whatsapp", label: "WhatsApp", status: "linked", detail: "+391" },
    ];
    client.updateResult = { connections: linked, error: "nope" };

    expect(await model.update({ connectionId: "whatsapp", action: "unlink" })).toBe("nope");
    expect(client.updates).toEqual([{ connectionId: "whatsapp", action: "unlink" }]);
    expect(model.getSnapshot()).toEqual({
      host: "online",
      connections: { kind: "ready", value: linked },
    });
  });

  it("asks again while a connection is linking, and stops once it is linked", async () => {
    vi.useFakeTimers();
    try {
      const client = new FakeClient({ plaionConnections: true });
      setup(client);
      await client.answer([
        { id: "whatsapp", type: "whatsapp", label: "WhatsApp", status: "linking" },
      ]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(client.requests).toBe(2);
      await client.answer([
        { id: "whatsapp", type: "whatsapp", label: "WhatsApp", status: "linked" },
      ]);
      await vi.advanceTimersByTimeAsync(6000);
      expect(client.requests).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports why the list could not be loaded", async () => {
    const client = new FakeClient({ plaionConnections: true });
    const { model } = setup(client);

    await client.fail("Request timed out");

    expect(model.getSnapshot()).toEqual({
      host: "online",
      connections: { kind: "error", message: "Request timed out" },
    });
  });

  it("goes offline when the host disconnects and asks again when it returns", async () => {
    const first = new FakeClient({ plaionConnections: true });
    const { model, setClient } = setup(first);
    await first.answer([WHATSAPP]);

    setClient(null);
    expect(model.getSnapshot()).toEqual({ host: "offline" });

    const second = new FakeClient({ plaionConnections: true });
    setClient(second);
    expect(model.getSnapshot()).toEqual({ host: "online", connections: { kind: "loading" } });
    expect(second.requests).toBe(1);
  });

  it("ignores an answer from a client the host has replaced", async () => {
    const stale = new FakeClient({ plaionConnections: true });
    const { model, setClient } = setup(stale);
    setClient(null);

    await stale.answer([WHATSAPP]);

    expect(model.getSnapshot()).toEqual({ host: "offline" });
  });

  it("does not ask again while the same client stays connected", () => {
    const client = new FakeClient({ plaionConnections: true });
    const { setClient } = setup(client);

    setClient(client);

    expect(client.requests).toBe(1);
  });

  it("stops watching the host when the last subscriber leaves", () => {
    const { unsubscribe, hostListenerCount } = setup(new FakeClient({ plaionConnections: true }));
    expect(hostListenerCount()).toBe(1);

    unsubscribe();

    expect(hostListenerCount()).toBe(0);
  });
});

describe("connectionRowView", () => {
  it("shows a connection that is not linked as a muted pill with no line under it", () => {
    expect(connectionRowView(WHATSAPP)).toEqual({
      statusLabelKey: "connections.status.notLinked",
      badge: "muted",
      hint: undefined,
      hintStatus: undefined,
    });
  });

  it("shows a linked connection as a success pill with its detail", () => {
    expect(
      connectionRowView({ ...WHATSAPP, status: "linked", detail: "+90 555 000 00 00" }),
    ).toEqual({
      statusLabelKey: "connections.status.linked",
      badge: "success",
      hint: "+90 555 000 00 00",
      hintStatus: undefined,
    });
  });

  it("marks the detail of a failed connection as an error", () => {
    expect(
      connectionRowView({ ...WHATSAPP, status: "error", detail: "The phone is offline" }),
    ).toMatchObject({ badge: "error", hint: "The phone is offline", hintStatus: "error" });
  });

  it("shows a connection being linked as a muted pill", () => {
    expect(connectionRowView({ ...WHATSAPP, status: "linking" })).toMatchObject({
      statusLabelKey: "connections.status.linking",
      badge: "muted",
    });
  });
});
