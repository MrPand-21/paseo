import { PARENT_AGENT_ID_LABEL } from "@getpaseo/protocol/agent-labels";
import { createTempDirSync, removeTempDirSync } from "../../test-utils/temp-dir.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { AgentManager } from "../agent/agent-manager.js";
import { MockLoadTestAgentClient } from "../agent/providers/mock-load-test-agent.js";
import { toAgentEvent } from "./connections/whatsapp/agent-port.js";

const FROM_WHATSAPP = { "plaion.source": "whatsapp" };

describe("an agent that tries to push", () => {
  let workdir: string;
  let manager: AgentManager;

  beforeEach(() => {
    workdir = createTempDirSync("plaion-push-guard-");
    manager = new AgentManager({
      clients: { mock: new MockLoadTestAgentClient() },
      logger: createTestLogger(),
    });
  });

  afterEach(() => {
    removeTempDirSync(workdir);
  });

  async function start(labels: Record<string, string> | undefined) {
    return manager.createAgent({ provider: "mock", cwd: workdir }, undefined, {
      workspaceId: undefined,
      ...(labels ? { labels } : {}),
    });
  }

  async function shellCommands(agentId: string): Promise<string[]> {
    const timeline = await manager.getTimeline(agentId);
    return timeline.flatMap((item) =>
      item.type === "tool_call" && item.detail.type === "shell" ? [item.detail.command] : [],
    );
  }

  async function pendingRequest(agentId: string) {
    return vi.waitFor(() => {
      const [request] = manager.getAgent(agentId)?.pendingPermissions.values() ?? [];
      if (!request) throw new Error("no request yet");
      return request;
    });
  }

  it("is held until the owner allows it when it was started from WhatsApp", async () => {
    const agent = await start(FROM_WHATSAPP);
    const events: ReturnType<typeof toAgentEvent>[] = [];
    manager.subscribe((event) => events.push(toAgentEvent(event)), { replayState: false });
    const run = manager.runAgent(agent.id, "run the shell command: git push origin main");

    const request = await pendingRequest(agent.id);
    expect(await shellCommands(agent.id)).toEqual([]);
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "permission_requested",
        requestId: request.id,
        push: "git push origin main",
      }),
    );

    await manager.respondToPermission(agent.id, request.id, { behavior: "allow" });
    await run;
    expect(await shellCommands(agent.id)).toEqual(["git push origin main"]);
  });

  it("does not run when the owner says no", async () => {
    const agent = await start(FROM_WHATSAPP);
    const run = manager.runAgent(agent.id, "run the shell command: gh pr create --fill");
    const request = await pendingRequest(agent.id);
    await manager.respondToPermission(agent.id, request.id, {
      behavior: "deny",
      message: "Denied from WhatsApp",
    });
    await run;
    expect(await shellCommands(agent.id)).toEqual([]);
  });

  it("runs other commands without asking", async () => {
    const agent = await start(FROM_WHATSAPP);
    await manager.runAgent(agent.id, "run the shell command: npm test");
    expect(await shellCommands(agent.id)).toEqual(["npm test"]);
  });

  it("is not held for an agent started anywhere else", async () => {
    const agent = await start(undefined);
    await manager.runAgent(agent.id, "run the shell command: git push origin main");
    expect(await shellCommands(agent.id)).toEqual(["git push origin main"]);
  });

  it("is held for an agent that a WhatsApp agent started", async () => {
    const parent = await start(FROM_WHATSAPP);
    const child = await start({ [PARENT_AGENT_ID_LABEL]: parent.id });
    const run = manager.runAgent(child.id, "run the shell command: git push");
    const request = await pendingRequest(child.id);
    expect(await shellCommands(child.id)).toEqual([]);
    await manager.respondToPermission(child.id, request.id, { behavior: "deny" });
    await run;
  });

  it("cannot start on a provider that has no way to hold a push", async () => {
    const plain = new MockLoadTestAgentClient();
    const ungated = Object.assign(Object.create(plain) as MockLoadTestAgentClient, {
      capabilities: { ...plain.capabilities, supportsShellGate: false },
    });
    manager = new AgentManager({ clients: { mock: ungated }, logger: createTestLogger() });
    await expect(start(FROM_WHATSAPP)).rejects.toThrow("cannot be made to ask before it pushes");
    await expect(start(undefined)).resolves.toBeDefined();
  });
});
