import path from "node:path";
import { readFile } from "node:fs/promises";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, removeTempDir } from "../../../../test-utils/temp-dir.js";
import { isAllowedSender, normalizeAllowed, WhatsAppBridge } from "./bridge.js";
import type { AgentPort } from "./chat.js";
import type { IncomingMessage, TransportEvent } from "./transport.js";

const ME = { phone: "391110000000@s.whatsapp.net", lid: "999@lid" };
const OTHER = "49222333444@s.whatsapp.net";
const NOW = 1_800_000_000_000;
const NO_COUNTS = { messagesIn: 0, messagesOut: 0, agentsStarted: 0, questionsAnswered: 0 };

function message(overrides: Partial<IncomingMessage>): IncomingMessage {
  return {
    id: "m1",
    chat: ME.phone,
    senders: [ME.phone],
    fromMe: true,
    text: "agents",
    timestamp: NOW / 1000,
    ...overrides,
  };
}

describe("who may talk to the agents", () => {
  it("always allows the owner's chat with themselves, by number or private id", () => {
    expect(isAllowedSender(message({}), ME, [])).toBe(true);
    expect(isAllowedSender(message({ senders: ["999@lid"] }), ME, [])).toBe(true);
  });

  it("ignores what the owner writes to someone else", () => {
    expect(isAllowedSender(message({ senders: ["49222@s.whatsapp.net"] }), ME, ["49222"])).toBe(
      false,
    );
  });

  it("allows another number only when it is on the list", () => {
    const other = message({ fromMe: false, senders: ["4922233344@s.whatsapp.net"] });
    expect(isAllowedSender(other, ME, [])).toBe(false);
    expect(isAllowedSender(other, ME, normalizeAllowed(["+49 222 333 44"]))).toBe(true);
  });

  it("drops entries that are not phone numbers", () => {
    expect(normalizeAllowed(["+39 333 123 4567", "abc", "12", "+39 333 123 4567"])).toEqual([
      "393331234567",
    ]);
  });
});

describe("the WhatsApp bridge", () => {
  let dir: string;
  let emit: (event: TransportEvent) => void;
  let sent: { chat: string; text: string }[];
  let loggedOut: boolean;
  let prompts: string[];
  let failSend: boolean;

  const makeBridge = () => {
    const agents: AgentPort = {
      list: () => [{ id: "a", title: "Task", status: "idle", updatedAt: 1 }],
      send: async (_agentId, text) => void prompts.push(text),
      projects: async () => [],
      workState: async () => null,
      start: async () => ({ id: "b", title: "New", account: "Claude" }),
      answerPermission: async () => undefined,
      lastReply: async () => "Done.",
    };
    const bridge = new WhatsAppBridge({
      dir,
      logger: pino({ level: "silent" }),
      now: () => NOW,
      renderQr: async (qr) => `image:${qr}`,
      startTransport: async ({ onEvent }) => {
        emit = onEvent;
        return {
          send: async (chat, text) => {
            if (failSend) throw new Error("The phone is offline");
            sent.push({ chat, text });
            return undefined;
          },
          logout: async () => {
            loggedOut = true;
          },
          stop: () => undefined,
        };
      },
    });
    bridge.attachAgents(agents);
    return bridge;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

  beforeEach(async () => {
    dir = await createTempDir("plaion-whatsapp-");
    sent = [];
    prompts = [];
    loggedOut = false;
    failSend = false;
  });

  afterEach(async () => {
    await removeTempDir(dir);
  });

  it("goes from not linked to a code to linked", async () => {
    const bridge = makeBridge();
    await bridge.start();
    expect(bridge.readState().status).toBe("not_linked");
    await bridge.link();
    emit({ type: "qr", qr: "abc" });
    await settle();
    expect(bridge.readState()).toMatchObject({ status: "linking", qr: "image:abc" });
    emit({ type: "open", me: ME });
    await settle();
    expect(bridge.readState()).toEqual({
      status: "linked",
      detail: "+391110000000",
      allowed: [],
      stats: {
        number: "391110000000",
        online: true,
        linkedSince: new Date(NOW).toISOString(),
        today: NO_COUNTS,
        total: NO_COUNTS,
      },
      updatesMinutes: 30,
      picked: [{}],
    });
  });

  const linked = async () => {
    const bridge = makeBridge();
    await bridge.link();
    emit({ type: "open", me: ME });
    await settle();
    return bridge;
  };
  const kinds = (bridge: WhatsAppBridge) => bridge.readActivity().map((event) => event.kind);

  it("records what comes in and what it answers, with the picked agent", async () => {
    const bridge = await linked();
    emit({ type: "message", message: message({ text: "1" }) });
    await settle();

    expect(bridge.readActivity()).toMatchObject([
      { direction: "out", kind: "reply_out", preview: "Now talking to Task." },
      { direction: "in", kind: "message_in", preview: "1" },
    ]);
    expect(bridge.readState()).toMatchObject({
      stats: {
        lastInAt: new Date(NOW).toISOString(),
        lastOutAt: new Date(NOW).toISOString(),
        today: { ...NO_COUNTS, messagesIn: 1, messagesOut: 1 },
      },
      picked: [{ agentTitle: "Task" }],
    });
  });

  it("records an ignored sender without number or text, and not what the owner writes to others", async () => {
    const bridge = await linked();
    emit({
      type: "message",
      message: message({ id: "x", fromMe: false, senders: [OTHER], chat: OTHER, text: "secret" }),
    });
    emit({ type: "message", message: message({ id: "y", senders: [OTHER], chat: OTHER }) });
    await settle();

    expect(bridge.readActivity()).toEqual([
      { at: new Date(NOW).toISOString(), direction: "in", kind: "sender_ignored" },
    ]);
    expect(JSON.stringify(bridge.readActivity())).not.toContain("49222");
  });

  it("records a started agent, a question asked and its answer", async () => {
    const bridge = await linked();
    emit({ type: "message", message: message({ text: "1" }) });
    await settle();
    emit({ type: "message", message: message({ id: "m2", text: "new add a test" }) });
    await settle();
    bridge.onAgentEvent({
      kind: "permission_requested",
      agentId: "a",
      requestId: "r1",
      summary: "Run the tests",
    });
    await settle();
    emit({ type: "message", message: message({ id: "m3", text: "yes" }) });
    await settle();

    expect(kinds(bridge)).toEqual([
      "reply_out",
      "question_answered",
      "message_in",
      "question_asked",
      "reply_out",
      "agent_started",
      "message_in",
      "reply_out",
      "message_in",
    ]);
    expect(bridge.readActivity()[5]).toMatchObject({ kind: "agent_started", agentTitle: "New" });
    expect(bridge.readState().stats?.total).toEqual({
      messagesIn: 3,
      messagesOut: 4,
      agentsStarted: 1,
      questionsAnswered: 1,
    });
  });

  it("keeps the words of an allowed number, and stops when it leaves the list", async () => {
    const bridge = await linked();
    await bridge.setAllowed(["+49 222 333 444"]);
    const fromOther = message({ fromMe: false, senders: [OTHER], chat: OTHER, text: "agents" });
    emit({ type: "message", message: fromOther });
    await settle();
    expect(bridge.readActivity()[0]).toMatchObject({
      kind: "reply_out",
      preview: expect.stringContaining("1. Task"),
    });
    expect(bridge.readState().picked).toEqual([{}, { number: "49222333444" }]);

    await bridge.setAllowed([]);
    bridge.onAgentEvent({ kind: "turn_failed", agentId: "a", error: "out of credit" });
    await settle();
    const toOther = bridge.readActivity().filter((event) => event.kind === "reply_out");
    expect(sent.filter((one) => one.chat === OTHER)).toHaveLength(2);
    expect(toOther.filter((event) => event.preview?.includes("out of credit"))).toHaveLength(1);
    expect(bridge.readState().picked).toEqual([{}]);
  });

  it("sends what the owner writes in the app to their own chat, and records it", async () => {
    const bridge = await linked();
    await bridge.sendFromApp("  Back at five  ");

    expect(sent).toEqual([{ chat: ME.phone, text: "\u200BBack at five" }]);
    expect(bridge.readActivity()).toMatchObject([
      { direction: "out", kind: "message_out", preview: "Back at five" },
    ]);
    // WhatsApp shows the owner's chat its own message; the bridge must not read it as a command.
    emit({ type: "message", message: message({ id: "echo", text: sent[0]?.text ?? "" }) });
    await settle();
    expect(sent).toHaveLength(1);
  });

  it("sends from the app to an allowed number only", async () => {
    const bridge = await linked();
    await bridge.setAllowed(["+49 222 333 444"]);
    await bridge.sendFromApp("Hello", "+49 222 333 444");
    expect(sent).toEqual([{ chat: OTHER, text: "\u200BHello" }]);

    await expect(bridge.sendFromApp("Hello", "49111")).rejects.toThrow("not on the allowed list");
    await expect(bridge.sendFromApp("   ")).rejects.toThrow("Write a message first");
    expect(sent).toHaveLength(1);
  });

  it("does not send from the app while not linked or reconnecting, and records nothing", async () => {
    const idle = makeBridge();
    await expect(idle.sendFromApp("Hello")).rejects.toThrow("WhatsApp is not linked");

    const bridge = await linked();
    emit({ type: "reconnecting" });
    await settle();
    expect(bridge.readState().stats?.online).toBe(false);
    await expect(bridge.sendFromApp("Hello")).rejects.toThrow("WhatsApp is reconnecting");

    emit({ type: "open", me: ME });
    await settle();
    expect(bridge.readState().stats?.online).toBe(true);
    failSend = true;
    await expect(bridge.sendFromApp("Hello")).rejects.toThrow("The phone is offline");
    expect(bridge.readActivity()).toEqual([]);
  });

  it("changes the updates interval, saves it and refuses nonsense", async () => {
    const bridge = await linked();
    await bridge.setUpdatesMinutes(0);
    expect(bridge.readState().updatesMinutes).toBe(0);
    expect(JSON.parse(await readFile(path.join(dir, "config.json"), "utf8"))).toMatchObject({
      updatesMinutes: 0,
    });
    await expect(bridge.setUpdatesMinutes(-5)).rejects.toThrow("whole number of minutes");
    await expect(bridge.setUpdatesMinutes(1.5)).rejects.toThrow("whole number of minutes");
  });

  it("keeps its activity across a restart and forgets it when unlinked", async () => {
    const bridge = await linked();
    await bridge.sendFromApp("Hello");
    await bridge.flushActivity();

    const next = makeBridge();
    await next.start();
    expect(next.readActivity()).toMatchObject([{ kind: "message_out", preview: "Hello" }]);

    await bridge.unlink();
    await bridge.flushActivity();
    expect(bridge.readActivity()).toEqual([]);
    const fresh = makeBridge();
    await fresh.start();
    expect(fresh.readActivity()).toEqual([]);
  });

  it("answers the owner, and reads neither its own replies nor old or foreign messages", async () => {
    const bridge = makeBridge();
    await bridge.link();
    emit({ type: "open", me: ME });
    await settle();

    emit({ type: "message", message: message({ text: "1" }) });
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("Now talking to Task.");

    emit({ type: "message", message: message({ id: "echo", text: sent[0]?.text ?? "" }) });
    emit({ type: "message", message: message({ id: "old", timestamp: NOW / 1000 - 600 }) });
    emit({
      type: "message",
      message: message({ id: "x", fromMe: false, senders: ["49222333444@s.whatsapp.net"] }),
    });
    await settle();
    expect(sent).toHaveLength(1);
    expect(prompts).toEqual([]);

    emit({ type: "message", message: message({ id: "m2", text: "fix the login page" }) });
    await settle();
    expect(prompts).toEqual(["fix the login page"]);
  });

  it("saves the allowed numbers and reads them back", async () => {
    const bridge = makeBridge();
    await bridge.setAllowed(["+49 222 333 444"]);
    expect(JSON.parse(await readFile(path.join(dir, "config.json"), "utf8"))).toEqual({
      allowed: ["49222333444"],
      updatesMinutes: 30,
    });
    const next = makeBridge();
    await next.start();
    expect(next.readState().allowed).toEqual(["49222333444"]);
  });

  it("forgets the link when the phone unlinks the device", async () => {
    const bridge = makeBridge();
    await bridge.link();
    emit({ type: "open", me: ME });
    await settle();
    emit({ type: "closed", loggedOut: true, reason: "This device was unlinked" });
    await settle();
    expect(bridge.readState()).toMatchObject({
      status: "not_linked",
      detail: "This device was unlinked",
    });
    expect(loggedOut).toBe(false);
  });
});
