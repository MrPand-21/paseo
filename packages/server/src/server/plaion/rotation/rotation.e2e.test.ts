import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createTempDirSync, removeTempDirSync } from "../../../test-utils/temp-dir.js";
import { afterEach, expect, onTestFinished, test } from "vitest";
import type { SessionOutboundMessage } from "@getpaseo/protocol/messages";
import { DaemonClient, type WebSocketLike } from "@getpaseo/client/internal/daemon-client";
import { WebSocket } from "ws";
import { createTestPaseoDaemon, type TestPaseoDaemon } from "../../test-utils/paseo-daemon.js";
import { holdsFilePath } from "./holds.js";

let daemon: TestPaseoDaemon | null = null;

afterEach(async () => {
  await daemon?.close();
  daemon = null;
});

test("a daemon agent that hits a usage limit finishes on the other login of its provider", async () => {
  const cwd = createTempDirSync("plaion-rotation-e2e-");
  onTestFinished(() => removeTempDirSync(cwd));

  daemon = await createTestPaseoDaemon({
    mcpEnabled: false,
    isDev: true,
    providerOverrides: {
      claude: { enabled: false },
      codex: { enabled: false },
      copilot: { enabled: false },
      opencode: { enabled: false },
      pi: { enabled: false },
      omp: { enabled: false },
      "mock-slow": { enabled: false },
      "mock-second": { extends: "mock", label: "Mock second", enabled: true },
    },
  });

  const messages: SessionOutboundMessage[] = [];
  const client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    clientId: randomUUID(),
    webSocketFactory: (wsUrl) => new WebSocket(wsUrl) as unknown as WebSocketLike,
    reconnect: { enabled: false },
  });
  client.subscribeRawMessages((message) => {
    messages.push(message);
  });
  await client.connect();
  onTestFinished(async () => {
    await client.close().catch(() => undefined);
  });

  const serverInfo = messages.find(
    (message) => message.type === "status" && message.payload.status === "server_info",
  );
  expect(
    serverInfo?.type === "status" && serverInfo.payload.status === "server_info"
      ? serverInfo.payload.features?.plaionProviderRotation
      : undefined,
  ).toBe(true);

  await client.fetchAgents({ subscribe: {} });
  const agent = await client.createAgent({
    config: {
      provider: "mock",
      cwd,
      providerOptions: { mockAssistantResponse: "Finished on the second account." },
    },
  });
  await client.sendAgentMessage(agent.id, "emit a synthetic usage limit failure");
  const finished = await client.waitForFinish(agent.id, 20_000);

  expect(finished.status).toBe("idle");
  expect(finished.final?.provider).toBe("mock-second");
  expect(finished.lastMessage).toBe("Finished on the second account.");

  const statuses = messages.flatMap((message) =>
    message.type === "agent_update" &&
    message.payload.kind === "upsert" &&
    message.payload.agent.id === agent.id
      ? message.payload.agent.status
      : [],
  );
  expect(statuses).not.toContain("error");

  const page = await client.fetchAgentTimeline(agent.id, { direction: "tail", limit: 50 });
  const markers = page.entries.flatMap((entry) =>
    entry.item.type === "provider_switch" ? entry.item : [],
  );
  expect(markers).toHaveLength(1);
  expect(markers[0]).toMatchObject({
    fromProvider: "mock",
    toProvider: "mock-second",
    cause: { kind: "usage_limit", window: "five_hour" },
  });
  expect(Date.parse(markers[0]?.cause?.resetsAt ?? "")).toBeGreaterThan(Date.now());

  const saved = JSON.parse(readFileSync(holdsFilePath(daemon.paseoHome), "utf8")) as {
    holds: Array<{ provider: string; source: string }>;
  };
  expect(saved.holds).toMatchObject([
    { provider: "mock", source: "rotation", window: "five_hour" },
  ]);
});
