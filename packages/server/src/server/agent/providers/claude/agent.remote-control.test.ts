import type { Query, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { expect, test } from "vitest";
import { createTestLogger } from "../../../../test-utils/test-logger.js";
import { remoteWakeHolds } from "../../../plaion/remote-wake-holds.js";
import type { AgentStreamEvent } from "../../agent-sdk-types.js";
import { ClaudeAgentClient } from "./agent.js";

const SESSION_ID = "7d0f5a52-6a0f-4a7e-9a31-0d5f5b8c1a10";

class FakeClaude {
  readonly remoteCalls: boolean[] = [];
  private readonly queue: SDKMessage[] = [];
  private wake: (() => void) | null = null;
  private closed = false;

  constructor(
    prompt: AsyncIterable<SDKMessage>,
    private readonly remoteError?: Error,
  ) {
    void this.answer(prompt);
  }

  private async answer(prompt: AsyncIterable<SDKMessage>): Promise<void> {
    for await (const message of prompt) {
      // Plaion shows its own prompt a tick after sending it. Claude never answers sooner.
      await new Promise((resolve) => setTimeout(resolve, 10));
      this.turn({ ...message, isReplay: true });
    }
  }

  turn(prompt: { uuid?: string; [key: string]: unknown }): void {
    this.emit({ type: "command_lifecycle", command_uuid: prompt.uuid, state: "started" });
    this.emit({ type: "system", subtype: "init", session_id: SESSION_ID });
    this.emit({ type: "system", subtype: "background_tasks_changed", tasks: [] });
    this.emit(prompt);
    this.emit({ type: "result", subtype: "success", session_id: SESSION_ID, result: "ok" });
  }

  emit(message: object): void {
    this.queue.push(message as SDKMessage);
    this.wake?.();
  }

  async enableRemoteControl(enabled: boolean): Promise<object> {
    this.remoteCalls.push(enabled);
    if (this.remoteError) throw this.remoteError;
    return { session_url: "https://claude.ai/code/session_test" };
  }

  async next(): Promise<IteratorResult<SDKMessage>> {
    while (!this.queue.length && !this.closed) {
      await new Promise<void>((resolve) => (this.wake = resolve));
    }
    const value = this.queue.shift();
    return value ? { value, done: false } : { value: undefined, done: true };
  }
  async return() {
    this.close();
    return { value: undefined, done: true as const };
  }
  close(): void {
    this.closed = true;
    this.wake?.();
  }
  async applyFlagSettings() {}
  async interrupt() {}
  async supportedCommands() {
    return [];
  }
  [Symbol.asyncIterator]() {
    return this;
  }
}

async function openChat(input: { remoteError?: Error; providerOptions?: object } = {}) {
  const started: FakeClaude[] = [];
  const client = new ClaudeAgentClient({
    logger: createTestLogger(),
    resolveBinary: async () => "/test/claude",
    queryFactory: ({ prompt }) => {
      const claude = new FakeClaude(prompt as AsyncIterable<SDKMessage>, input.remoteError);
      started.push(claude);
      return claude as unknown as Query;
    },
  });
  const session = await client.createSession({
    provider: "claude",
    cwd: process.cwd(),
    model: "claude-haiku-5-5",
    ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
  });
  const prompts: string[] = [];
  const warnings: string[] = [];
  let turnsEnded = 0;
  session.subscribe((event: AgentStreamEvent) => {
    if (event.type === "timeline" && event.item.type === "user_message")
      prompts.push(event.item.text);
    if (event.type === "timeline" && event.item.type === "notification")
      warnings.push(event.item.message);
    if (event.type === "turn_completed") turnsEnded += 1;
  });
  await session.startTurn("from Plaion");
  await expect.poll(() => turnsEnded, { timeout: 10_000 }).toBe(1);
  return { session, claude: started[0], prompts, warnings, turnsEnded: () => turnsEnded };
}

test("shows a prompt typed in the Claude app, and its own prompts once", async () => {
  const chat = await openChat();
  try {
    chat.claude.turn({
      type: "user",
      uuid: "3f0c2f55-6f0e-4df0-8f6e-1f6b0c1f8f11",
      isReplay: true,
      origin: { kind: "human" },
      parent_tool_use_id: null,
      session_id: SESSION_ID,
      message: { role: "user", content: "from my phone" },
    });
    await expect.poll(chat.turnsEnded, { timeout: 10_000 }).toBe(2);
    await expect
      .poll(() => chat.prompts, { timeout: 10_000 })
      .toEqual(["from Plaion", "from my phone"]);
    chat.claude.turn({
      type: "user",
      uuid: "3f0c2f55-6f0e-4df0-8f6e-1f6b0c1f8f12",
      isReplay: true,
      session_id: SESSION_ID,
      message: {
        role: "user",
        content:
          "<command-name>/context</command-name><command-message>context</command-message><command-args></command-args>",
      },
    });
    await expect.poll(() => chat.prompts.at(-1), { timeout: 10_000 }).toBe("/context");
  } finally {
    await chat.session.close();
  }
});

test("is on by default, keeps the chat reachable, and follows the toggle", async () => {
  const chat = await openChat();
  try {
    expect(chat.claude.remoteCalls).toEqual([true]);
    expect(remoteWakeHolds.values()).toHaveLength(1);
    expect(chat.session.isReachableRemotely?.()).toBe(true);

    await chat.session.applyOptions?.({ remote_control: false });
    expect(chat.claude.remoteCalls).toEqual([true, false]);
    expect(remoteWakeHolds.values()).toHaveLength(0);
    expect(chat.session.isReachableRemotely?.()).toBe(false);

    await chat.session.applyOptions?.({ remote_control: true });
    expect(remoteWakeHolds.values()).toHaveLength(1);
  } finally {
    await chat.session.close();
  }
  expect(remoteWakeHolds.values()).toHaveLength(0);
});

test("listing slash commands does not put a chat in the Claude app", async () => {
  const claude: FakeClaude[] = [];
  const client = new ClaudeAgentClient({
    logger: createTestLogger(),
    resolveBinary: async () => "/test/claude",
    queryFactory: ({ prompt }) => {
      claude.push(new FakeClaude(prompt as AsyncIterable<SDKMessage>));
      return claude[0] as unknown as Query;
    },
  });
  const session = await client.createSession({ provider: "claude", cwd: process.cwd() });
  await session.listCommands?.();
  await session.close();
  expect(claude[0]?.remoteCalls).toEqual([]);
});

test("stays off when the chat was opened with it off", async () => {
  const chat = await openChat({ providerOptions: { remote_control: false } });
  try {
    expect(chat.claude.remoteCalls).toEqual([]);
    expect(remoteWakeHolds.values()).toHaveLength(0);
  } finally {
    await chat.session.close();
  }
});

test("a login without Remote Control keeps the chat working and explains a manual attempt", async () => {
  const chat = await openChat({ remoteError: new Error("Not enabled for your organization") });
  try {
    expect(chat.prompts).toEqual(["from Plaion"]);
    expect(remoteWakeHolds.values()).toHaveLength(0);
    expect(chat.warnings).toEqual([expect.stringContaining("Not enabled for your organization")]);
    await chat.session.applyOptions?.({ remote_control: false });
    await expect(chat.session.applyOptions?.({ remote_control: true })).rejects.toThrow(
      "Not enabled for your organization",
    );
  } finally {
    await chat.session.close();
  }
});
