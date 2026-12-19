import { describe, expect, it } from "vitest";
import { parseCommand, toWhatsAppText, WhatsAppChat, type AgentPort } from "./chat.js";

function setup() {
  const sent: { agentId: string; text: string }[] = [];
  const answers: { requestId: string; allow: boolean }[] = [];
  const replies: string[] = [];
  const agents: AgentPort = {
    list: () => [
      { id: "old", title: "Old task", status: "idle", updatedAt: 1 },
      { id: "new", title: "New task", status: "running", updatedAt: 2 },
    ],
    send: async (agentId, text) => void sent.push({ agentId, text }),
    answerPermission: async (_agentId, requestId, allow) => void answers.push({ requestId, allow }),
    lastReply: async () => "Done. **Two** files changed.",
  };
  const chat = new WhatsAppChat(agents, async (_chat, text) => void replies.push(text));
  return { chat, sent, answers, replies };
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

  it("cuts a very long reply", () => {
    expect(toWhatsAppText("x".repeat(5000))).toHaveLength(3500 + "\n… (cut)".length);
  });
});
