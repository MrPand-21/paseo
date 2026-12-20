import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, removeTempDir } from "../../../../test-utils/temp-dir.js";
import { ACTIVITY_LIMIT, ActivityStore } from "./activity.js";

const HOUR_MS = 3_600_000;
// Noon, so adding a few hours stays inside the same day in any time zone the test runs in.
const NOON = new Date(2030, 0, 15, 12).getTime();

describe("the WhatsApp activity record", () => {
  let dir: string;
  let file: string;
  let clock: number;
  const makeStore = () => new ActivityStore({ file, now: () => clock });

  beforeEach(async () => {
    dir = await createTempDir("plaion-activity-");
    file = path.join(dir, "nested", "activity.json");
    clock = NOON;
  });

  afterEach(async () => {
    await removeTempDir(dir);
  });

  it("lists events newest first, each with its direction", () => {
    const store = makeStore();
    store.record({ kind: "message_in", text: "agents", trusted: true });
    clock += 1000;
    store.record({ kind: "reply_out", text: "No agents on this host yet.", trusted: true });

    expect(store.recent()).toEqual([
      {
        at: new Date(NOON + 1000).toISOString(),
        direction: "out",
        kind: "reply_out",
        preview: "No agents on this host yet.",
      },
      {
        at: new Date(NOON).toISOString(),
        direction: "in",
        kind: "message_in",
        preview: "agents",
      },
    ]);
  });

  it("keeps only the last events and still counts every one", () => {
    const store = makeStore();
    for (let index = 0; index < ACTIVITY_LIMIT + 7; index += 1) {
      store.record({ kind: "message_in", text: `message ${index}`, trusted: true });
    }

    const events = store.recent();
    expect(events).toHaveLength(ACTIVITY_LIMIT);
    expect(events[0]?.preview).toBe(`message ${ACTIVITY_LIMIT + 6}`);
    expect(events.at(-1)?.preview).toBe("message 7");
    expect(store.stats().total.messagesIn).toBe(ACTIVITY_LIMIT + 7);
  });

  it("counts by kind, and records when a message last came in and went out", () => {
    const store = makeStore();
    store.record({ kind: "message_in", text: "new fix the login page", trusted: true });
    store.record({ kind: "agent_started", agentTitle: "fix the login page", trusted: true });
    clock += 1000;
    store.record({ kind: "reply_out", text: "Started.", trusted: true });
    store.record({ kind: "question_asked", text: "Task asks: run tests?", trusted: true });
    store.record({ kind: "summary_sent", text: "Updates", trusted: true });
    store.record({ kind: "message_out", text: "From the app", trusted: true });
    store.record({ kind: "question_answered", agentTitle: "Task", trusted: true });
    store.record({ kind: "sender_ignored", trusted: false });

    const counts = { messagesIn: 1, messagesOut: 4, agentsStarted: 1, questionsAnswered: 1 };
    expect(store.stats()).toEqual({
      lastInAt: new Date(NOON).toISOString(),
      lastOutAt: new Date(NOON + 1000).toISOString(),
      today: counts,
      total: counts,
    });
    expect(store.recent().find((event) => event.kind === "agent_started")).toMatchObject({
      direction: "in",
      agentTitle: "fix the login page",
    });
  });

  it("starts today's counts over at midnight and keeps the totals", () => {
    const store = makeStore();
    store.record({ kind: "message_in", text: "one", trusted: true });
    clock += 24 * HOUR_MS;

    expect(store.stats().today.messagesIn).toBe(0);
    expect(store.stats().total.messagesIn).toBe(1);

    store.record({ kind: "message_in", text: "two", trusted: true });
    expect(store.stats().today.messagesIn).toBe(1);
    expect(store.stats().total.messagesIn).toBe(2);
  });

  it("keeps no words from a chat that is not trusted", () => {
    const store = makeStore();
    store.record({ kind: "reply_out", text: "Task finished.", trusted: false });

    expect(store.recent()[0]).toEqual({
      at: new Date(NOON).toISOString(),
      direction: "out",
      kind: "reply_out",
    });
  });

  it("records an ignored sender without text, and a run of them as one event", () => {
    const store = makeStore();
    store.record({ kind: "sender_ignored", text: "hello", agentTitle: "x", trusted: true });
    clock += 1000;
    store.record({ kind: "sender_ignored", text: "anyone?", trusted: false });
    clock += 1000;
    store.record({ kind: "sender_ignored", trusted: false });

    expect(store.recent()).toEqual([
      {
        at: new Date(NOON + 2000).toISOString(),
        direction: "in",
        kind: "sender_ignored",
        count: 3,
      },
    ]);
    expect(store.stats().total.messagesIn).toBe(0);
  });

  it("shortens a long message to one line", () => {
    const store = makeStore();
    store.record({ kind: "message_in", text: `first\n\nsecond ${"x".repeat(300)}`, trusted: true });

    const preview = store.recent()[0]?.preview ?? "";
    expect(preview.startsWith("first second xxx")).toBe(true);
    expect(preview).toHaveLength(141);
  });

  it("is still there after a restart", async () => {
    const store = makeStore();
    store.markLinked();
    store.record({ kind: "message_in", text: "agents", trusted: true });
    store.record({ kind: "reply_out", text: "No agents on this host yet.", trusted: true });
    await store.flush();

    const next = makeStore();
    await next.load();
    expect(next.recent()).toEqual(store.recent());
    expect(next.stats()).toEqual(store.stats());
    expect(next.stats().linkedSince).toBe(new Date(NOON).toISOString());
  });

  it("keeps the first linked time across reconnects", () => {
    const store = makeStore();
    store.markLinked();
    clock += HOUR_MS;
    store.markLinked();

    expect(store.stats().linkedSince).toBe(new Date(NOON).toISOString());
  });

  it("forgets everything when cleared, on disk too", async () => {
    const store = makeStore();
    store.markLinked();
    store.record({ kind: "message_in", text: "agents", trusted: true });
    store.clear();
    await store.flush();

    expect(store.recent()).toEqual([]);
    expect(store.stats().linkedSince).toBeUndefined();
    await expect(readFile(file, "utf8")).rejects.toThrow();
  });

  it("starts empty when the saved file is not what it wrote", async () => {
    const store = makeStore();
    store.record({ kind: "message_in", text: "agents", trusted: true });
    await store.flush();
    await writeFile(file, JSON.stringify({ events: "nope" }));

    const next = makeStore();
    await next.load();
    expect(next.recent()).toEqual([]);
  });
});
