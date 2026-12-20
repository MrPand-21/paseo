import { describe, expect, it } from "vitest";
import { parseCommand, toWhatsAppText, WhatsAppChat, type AgentPort } from "./chat.js";

function setup(options: { updatesMinutes?: number } = {}) {
  const clock = { now: 0 };
  const started: { likeAgentId: string; prompt: string }[] = [];
  const sent: { agentId: string; text: string }[] = [];
  const answers: { requestId: string; allow: boolean }[] = [];
  const replies: string[] = [];
  const agents: AgentPort = {
    list: () => [
      { id: "old", title: "Old task", status: "idle", updatedAt: 1 },
      { id: "new", title: "New task", status: "running", updatedAt: 2 },
    ],
    send: async (agentId, text) => void sent.push({ agentId, text }),
    start: async (likeAgentId, prompt) => {
      started.push({ likeAgentId, prompt });
      return { id: "fresh", title: "Fresh task", account: "Claude (profile 2)" };
    },
    answerPermission: async (_agentId, requestId, allow) => void answers.push({ requestId, allow }),
    lastReply: async () => "Done. **Two** files changed.",
  };
  const chat = new WhatsAppChat(agents, async (_chat, text) => void replies.push(text), {
    updatesMinutes: options.updatesMinutes,
    now: () => clock.now,
  });
  return { chat, sent, answers, replies, started, clock };
}

describe("parseCommand", () => {
  it.each([
    ["agents", { kind: "agents" }],
    [" Status ", { kind: "agents" }],
    ["2", { kind: "use", index: 2 }],
    ["use 3", { kind: "use", index: 3 }],
    ["YES", { kind: "answer", allow: true }],
    ["no", { kind: "answer", allow: false }],
    ["fix the login page", { kind: "prompt", text: "fix the login page" }],
    ["yes please do it", { kind: "prompt", text: "yes please do it" }],
    ["new fix the login page", { kind: "new", text: "fix the login page" }],
    ["New: add a test", { kind: "new", text: "add a test" }],
    ["newer ideas please", { kind: "prompt", text: "newer ideas please" }],
    ["updates", { kind: "updates", minutes: null }],
    ["updates 15", { kind: "updates", minutes: 15 }],
    ["Updates off", { kind: "updates", minutes: 0 }],
  ])("reads %j", (text, command) => {
    expect(parseCommand(text)).toEqual(command);
  });
});

describe("a WhatsApp chat", () => {
  it("lists agents newest first and sends to the one picked", async () => {
    const { chat, sent, replies } = setup();
    await chat.handleMessage("me", "agents");
    expect(replies[0]).toContain("1. New task · running\n2. Old task · idle");
    await chat.handleMessage("me", "1");
    expect(replies[1]).toBe("Now talking to New task.");
    await chat.handleMessage("me", "fix the login page");
    expect(sent).toEqual([{ agentId: "new", text: "fix the login page" }]);
  });

  it("asks for an agent before it sends anything", async () => {
    const { chat, sent, replies } = setup();
    await chat.handleMessage("me", "fix the login page");
    expect(sent).toEqual([]);
    expect(replies[0]).toContain("Pick an agent first.");
  });

  it("reports the picked agent's reply and nobody else's", async () => {
    const { chat, replies } = setup();
    await chat.handleMessage("me", "2");
    replies.length = 0;
    await chat.handleAgentEvent({ kind: "turn_completed", agentId: "new" });
    expect(replies).toEqual([]);
    await chat.handleAgentEvent({ kind: "turn_completed", agentId: "old" });
    expect(replies).toEqual(["Done. *Two* files changed."]);
  });

  it("relays a permission request and answers it once", async () => {
    const { chat, answers, replies } = setup();
    await chat.handleMessage("me", "1");
    await chat.handleAgentEvent({
      kind: "permission_requested",
      agentId: "new",
      requestId: "r1",
      summary: "Bash: git push",
    });
    expect(replies.at(-1)).toContain("New task asks: Bash: git push");
    await chat.handleMessage("me", "no");
    expect(answers).toEqual([{ requestId: "r1", allow: false }]);
    await chat.handleMessage("me", "yes");
    expect(answers).toHaveLength(1);
    expect(replies.at(-1)).toBe("Nothing is waiting for an answer.");
  });

  it("starts a new agent beside the picked one and talks to it from then on", async () => {
    const { chat, started, sent, replies } = setup();
    await chat.handleMessage("me", "new fix the login page");
    expect(started).toEqual([]);
    expect(replies.at(-1)).toContain("Pick an agent first.");

    await chat.handleMessage("me", "2");
    await chat.handleMessage("me", "new fix the login page");
    expect(started).toEqual([{ likeAgentId: "old", prompt: "fix the login page" }]);
    expect(replies.at(-1)).toBe(
      "Started Fresh task on Claude (profile 2). You are now talking to it.",
    );
    await chat.handleMessage("me", "and add a test");
    expect(sent).toEqual([{ agentId: "fresh", text: "and add a test" }]);
  });

  it("gathers long turns of other agents into one summary when it is due", async () => {
    const { chat, replies, clock } = setup({ updatesMinutes: 30 });
    chat.addChat("me");
    await chat.handleAgentEvent({ kind: "turn_completed", agentId: "old", durationMs: 5_000 });
    await chat.handleAgentEvent({ kind: "turn_completed", agentId: "new", durationMs: 120_000 });
    clock.now = 29 * 60_000;
    await chat.tick();
    expect(replies).toEqual([]);
    clock.now = 31 * 60_000;
    await chat.tick();
    expect(replies).toEqual(["Updates\n• *New task* finished: Done. **Two** files changed."]);
    clock.now = 90 * 60_000;
    await chat.tick();
    expect(replies).toHaveLength(1);
  });

  it("sends no summary when updates are off, and tells a stop or a question at once", async () => {
    const { chat, replies, answers, clock } = setup({ updatesMinutes: 30 });
    chat.addChat("me");
    await chat.handleMessage("me", "updates off");
    replies.length = 0;
    await chat.handleAgentEvent({ kind: "turn_completed", agentId: "new", durationMs: 120_000 });
    clock.now = 120 * 60_000;
    await chat.tick();
    expect(replies).toEqual([]);

    await chat.handleAgentEvent({ kind: "turn_failed", agentId: "old", error: "out of memory" });
    expect(replies.at(-1)).toBe("Old task stopped: out of memory");
    await chat.handleAgentEvent({
      kind: "permission_requested",
      agentId: "new",
      requestId: "r9",
      summary: "Bash: git push",
    });
    await chat.handleMessage("me", "yes");
    expect(answers).toEqual([{ requestId: "r9", allow: true }]);
  });

  it("cuts a very long reply", () => {
    expect(toWhatsAppText("x".repeat(5000))).toHaveLength(3500 + "\n… (cut)".length);
  });
});
