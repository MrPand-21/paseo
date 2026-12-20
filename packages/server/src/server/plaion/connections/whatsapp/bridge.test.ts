import path from "node:path";
import { readFile } from "node:fs/promises";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, removeTempDir } from "../../../../test-utils/temp-dir.js";
import { isAllowedSender, normalizeAllowed, WhatsAppBridge } from "./bridge.js";
import type { AgentPort } from "./chat.js";
import type { IncomingMessage, TransportEvent } from "./transport.js";

const ME = { phone: "391110000000@s.whatsapp.net", lid: "999@lid" };
const NOW = 1_800_000_000_000;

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
    expect(bridge.readState()).toEqual({ status: "linked", detail: "+391110000000", allowed: [] });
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
