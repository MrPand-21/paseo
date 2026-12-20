import { describe, expect, it, vi } from "vitest";
import type {
  PlaionConnection,
  PlaionConnectionActivityEvent,
  PlaionConnectionStats,
} from "@getpaseo/protocol/plaion/connections";
import {
  OWN_CHAT,
  activityKeys,
  activityRowView,
  activitySignature,
  connectionRowView,
  countRows,
  createConnectionsModel,
  sendTargets,
  updatesChoices,
  type ConnectionMessage,
  type ConnectionsClient,
} from "./model";

const WHATSAPP: PlaionConnection = {
  id: "whatsapp",
  type: "whatsapp",
  label: "WhatsApp",
  status: "not_linked",
};

const STATS: PlaionConnectionStats = {
  number: "391110000000",
  online: true,
  linkedSince: "2030-01-10T09:00:00.000Z",
  lastInAt: "2030-01-15T12:00:00.000Z",
  today: { messagesIn: 2, messagesOut: 3, agentsStarted: 1, questionsAnswered: 0 },
  total: { messagesIn: 40, messagesOut: 55, agentsStarted: 6, questionsAnswered: 4 },
};

const LINKED: PlaionConnection = {
  ...WHATSAPP,
  status: "linked",
  detail: "+391110000000",
  allowed: ["49222333444"],
  stats: STATS,
  updatesMinutes: 30,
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
  sends: ConnectionMessage[] = [];
  sendResult: { connections: PlaionConnection[]; error: string | null } | Error = {
    connections: [],
    error: null,
  };
  async sendPlaionConnectionMessage(input: ConnectionMessage) {
    this.sends.push(input);
    if (this.sendResult instanceof Error) throw this.sendResult;
    return this.sendResult;
  }
  activity: { events: PlaionConnectionActivityEvent[]; error: string | null } | Error = {
    events: [],
    error: null,
  };
  async fetchPlaionConnectionActivity() {
    if (this.activity instanceof Error) throw this.activity;
    return this.activity;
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

  it("asks again every few seconds while a detail is open, and stops when it closes", async () => {
    vi.useFakeTimers();
    try {
      const client = new FakeClient({ plaionConnections: true });
      const { model, publishedCount } = setup(client);
      await client.answer([LINKED]);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(client.requests).toBe(1);

      const stop = model.watch();
      await vi.advanceTimersByTimeAsync(5000);
      expect(client.requests).toBe(2);

      const published = publishedCount();
      await client.answer([LINKED]);
      expect(publishedCount()).toBe(published);
      await vi.advanceTimersByTimeAsync(5000);
      expect(client.requests).toBe(3);

      await client.answer([{ ...LINKED, stats: { ...STATS, online: false } }]);
      expect(publishedCount()).toBe(published + 1);

      stop();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(client.requests).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends a message, applies the answer and reports what went wrong", async () => {
    const client = new FakeClient({ plaionConnections: true });
    const { model } = setup(client);
    await client.answer([LINKED]);
    const after = [{ ...LINKED, stats: { ...STATS, lastOutAt: "2030-01-15T12:05:00.000Z" } }];
    client.sendResult = { connections: after, error: null };

    expect(await model.send({ connectionId: "whatsapp", text: "Hello", to: "49222" })).toBeNull();
    expect(client.sends).toEqual([{ connectionId: "whatsapp", text: "Hello", to: "49222" }]);
    expect(model.getSnapshot()).toEqual({
      host: "online",
      connections: { kind: "ready", value: after },
    });

    client.sendResult = { connections: after, error: "WhatsApp is reconnecting" };
    expect(await model.send({ connectionId: "whatsapp", text: "Hello" })).toBe(
      "WhatsApp is reconnecting",
    );
    client.sendResult = new Error("Request timed out");
    expect(await model.send({ connectionId: "whatsapp", text: "Hello" })).toBe("Request timed out");
  });

  it("loads a connection's activity, or says why it could not", async () => {
    const client = new FakeClient({ plaionConnections: true });
    const { model } = setup(client);
    await client.answer([LINKED]);
    const events: PlaionConnectionActivityEvent[] = [
      { at: "2030-01-15T12:00:00.000Z", direction: "in", kind: "message_in", preview: "agents" },
    ];

    client.activity = { events, error: null };
    expect(await model.loadActivity("whatsapp")).toEqual({ kind: "ready", value: events });

    client.activity = { events: [], error: "This connection cannot be changed on this host" };
    expect(await model.loadActivity("whatsapp")).toEqual({
      kind: "error",
      message: "This connection cannot be changed on this host",
    });

    client.activity = new Error("Request timed out");
    expect(await model.loadActivity("whatsapp")).toEqual({
      kind: "error",
      message: "Request timed out",
    });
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

describe("the detail view's parts", () => {
  it("reads an event as a label, a direction and one line of detail", () => {
    expect(
      activityRowView({
        at: "2030-01-15T12:00:00.000Z",
        direction: "in",
        kind: "agent_started",
        agentTitle: "Fix the login page",
        preview: "new fix the login page",
      }),
    ).toEqual({
      labelKey: "connections.activity.kinds.agentStarted",
      direction: "in",
      detail: "Fix the login page · new fix the login page",
      count: undefined,
    });
  });

  it("shows an ignored sender with no detail, and how many when there were several", () => {
    const ignored = { at: "2030-01-15T12:00:00.000Z", direction: "in", kind: "sender_ignored" };
    expect(activityRowView({ ...ignored, direction: "in", kind: "sender_ignored" })).toEqual({
      labelKey: "connections.activity.kinds.senderIgnored",
      direction: "in",
      detail: undefined,
      count: undefined,
    });
    expect(
      activityRowView({ ...ignored, direction: "in", kind: "sender_ignored", count: 3 }).count,
    ).toBe(3);
  });

  it("gives each event its own key, also when two share a time and a kind", () => {
    const reply = { at: "2030-01-15T12:00:00.000Z", direction: "out", kind: "reply_out" } as const;
    const keys = activityKeys([reply, reply, { ...reply, kind: "summary_sent" }]);
    expect(new Set(keys).size).toBe(3);
    expect(activityKeys([reply, reply])).toEqual(keys.slice(0, 2));
  });

  it("lists the four counts for today and in total", () => {
    expect(countRows(STATS)).toEqual([
      { key: "messagesIn", labelKey: "connections.counts.messagesIn", today: 2, total: 40 },
      { key: "messagesOut", labelKey: "connections.counts.messagesOut", today: 3, total: 55 },
      { key: "agentsStarted", labelKey: "connections.counts.agentsStarted", today: 1, total: 6 },
      {
        key: "questionsAnswered",
        labelKey: "connections.counts.questionsAnswered",
        today: 0,
        total: 4,
      },
    ]);
  });

  it("knows when something new went through, and not when only the link's state moved", () => {
    const before = activitySignature(STATS);
    expect(activitySignature({ ...STATS, online: false })).toBe(before);
    expect(activitySignature({ ...STATS, total: { ...STATS.total, messagesIn: 41 } })).not.toBe(
      before,
    );
    expect(activitySignature({ ...STATS, lastOutAt: "2030-01-15T12:05:00.000Z" })).not.toBe(before);
    expect(activitySignature(undefined)).toBe("");
  });

  it("offers the owner's own chat first, then each allowed number", () => {
    expect(sendTargets(LINKED)).toEqual([OWN_CHAT, "49222333444"]);
    expect(sendTargets(WHATSAPP)).toEqual([OWN_CHAT]);
  });

  it("offers the usual intervals, plus one set from the chat", () => {
    expect(updatesChoices(30)).toEqual([0, 15, 30, 60, 120]);
    expect(updatesChoices(45)).toEqual([0, 15, 30, 45, 60, 120]);
    expect(updatesChoices(undefined)).toEqual([0, 15, 30, 60, 120]);
  });
});
