import { describe, expect, it } from "vitest";
import { createTestLogger } from "../../../../test-utils/test-logger.js";
import type { CreateAgentFromMcpInput } from "../../../agent/create-agent/create.js";
import { createAgentPort, REPORT_INSTRUCTION, type AgentPortDeps } from "./agent-port.js";

const projectRecord = (
  id: string,
  displayName: string,
  customName: string | null,
  day: number,
) => ({
  projectId: id,
  displayName,
  customName,
  rootPath: `/code/${displayName}`,
  updatedAt: `2026-01-0${day}T00:00:00.000Z`,
  archivedAt: displayName === "gone" ? "2026-02-01T00:00:00.000Z" : null,
});

const PROJECTS = [
  projectRecord("p-old", "old", null, 1),
  projectRecord("p-ivy", "ivy", "Ivy", 2),
  projectRecord("p-gone", "gone", null, 3),
];

function setup(agents: Record<string, unknown> = {}) {
  const created: CreateAgentFromMcpInput[] = [];
  const deps = {
    agentManager: { getAgent: (id: string) => agents[id] ?? null },
    agentStorage: {
      lastUserMessageAtByWorkspace: async () => new Map([["w-ivy", "2026-03-01T00:00:00.000Z"]]),
    },
    agentMessages: () => null,
    createAgent: async (input: CreateAgentFromMcpInput) => {
      created.push(input);
      return { snapshot: { id: "fresh" } };
    },
    pickAccount: async (preferred: string) => (preferred === "claude" ? "claude-2" : preferred),
    accountLabel: (provider: string) => `Label of ${provider}`,
    projectRegistry: {
      list: async () => PROJECTS,
      get: async (id: string) => PROJECTS.find((project) => project.projectId === id) ?? null,
    },
    workspaceRegistry: {
      listAll: async () => [{ workspaceId: "w-ivy", projectId: "p-ivy" }],
    },
    providerInfo: (provider: string) => ({
      base: provider.startsWith("claude") ? "claude" : provider,
      defaultModeId: "auto",
    }),
    readWorkState: async (cwd: string) => ({ branch: cwd, ahead: 0, uncommitted: 0 }),
    logger: createTestLogger(),
  } as unknown as AgentPortDeps;
  return { port: createAgentPort(deps), created };
}

describe("the agent port", () => {
  it("lists open projects, the one used last first, under the name the owner gave", async () => {
    const { port } = setup();
    expect(await port.projects()).toEqual([
      { id: "p-ivy", name: "Ivy", cwd: "/code/ivy" },
      { id: "p-old", name: "old", cwd: "/code/old" },
    ]);
  });

  it("starts in a project on the freest Claude login, marked as started from WhatsApp", async () => {
    const { port, created } = setup();
    const started = await port.start({ projectId: "p-ivy" }, "fix the login");
    expect(started).toEqual({ id: "fresh", title: "fix the login", account: "Label of claude-2" });
    expect(created).toEqual([
      expect.objectContaining({
        provider: "claude-2",
        cwd: "/code/ivy",
        // The host default is auto, where a push question might not reach the owner.
        mode: "acceptEdits",
        labels: { "plaion.source": "whatsapp" },
        initialPrompt: `fix the login\n\n${REPORT_INSTRUCTION}`,
      }),
    ]);
    expect(created[0]).not.toHaveProperty("workspaceId");
  });

  it("refuses a project that is archived or gone", async () => {
    const { port } = setup();
    await expect(port.start({ projectId: "p-gone" }, "x")).rejects.toThrow("no longer");
    await expect(port.start({ projectId: "p-none" }, "x")).rejects.toThrow("no longer");
  });

  it("starts beside an agent with that agent's project, model and mode", async () => {
    const like = {
      provider: "codex",
      cwd: "/code/old",
      workspaceId: "w-old",
      currentModeId: "full-access",
      config: { model: "gpt", thinkingOptionId: "high" },
    };
    const { port, created } = setup({ like });
    await port.start({ likeAgentId: "like" }, "add a test");
    expect(created[0]).toMatchObject({
      provider: "codex/gpt",
      cwd: "/code/old",
      workspaceId: "w-old",
      mode: "full-access",
      thinking: "high",
    });
  });

  it("reads git only for an agent started from WhatsApp", async () => {
    const { port } = setup({
      ours: { cwd: "/code/ivy", labels: { "plaion.source": "whatsapp" } },
      theirs: { cwd: "/code/old", labels: {} },
    });
    expect(await port.workState("ours")).toEqual({ branch: "/code/ivy", ahead: 0, uncommitted: 0 });
    expect(await port.workState("theirs")).toBeNull();
    expect(await port.workState("missing")).toBeNull();
  });
});
