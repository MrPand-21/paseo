import type { RpcOutput } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readKeys, saveKey } from "./server/key.js";
import { desktop } from "./server/mac.js";
import { program, programsDir, runProgram } from "./server/programs.js";
import { createTools } from "./server/tools.js";
import {
  computerControlSettings,
  openAccessibilityRpc,
  type Provider,
  saveKeyRpc,
  statusRpc,
} from "./shared/settings.js";

const ACCESSIBILITY_PAGE =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";

interface DesktopStatus {
  permissions?: { accessibility?: { state?: string } };
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(computerControlSettings);
  const control = createTools();

  server.addHook("agent.open.before", async ({ request }) => {
    // Background agents write titles and summaries; they never need the screen.
    if (request.background || !programsDir()) return;
    const saved = await settings.read();
    if (saved.status !== "ready" || !saved.values.enabled) return;
    const hasKey = (await readKeys()).length > 0;
    // Paseo says "no MCP" for Pi until Pi has started, although Pi takes the servers.
    const takesServers = request.capabilities.mcpServers || request.provider === "pi";
    return {
      ...request,
      tools: hasKey ? [...request.tools, ...control.tools] : request.tools,
      mcpServers: takesServers
        ? {
            ...request.mcpServers,
            desktop: { type: "stdio", command: program("agent-desktop"), args: ["mcp"] },
          }
        : request.mcpServers,
    };
  });
  server.addHook("agent.close.after", async ({ agent }) => control.forget(agent.id));

  server.handle(statusRpc, async (): Promise<RpcOutput<typeof statusRpc>> => {
    const supported = programsDir() !== null;
    const status = supported ? (await desktop<DesktopStatus>("status")).data : undefined;
    const state = status?.permissions?.accessibility?.state;
    const keys = await readKeys();
    const sourceOf = (provider: Provider) =>
      keys.find((key) => key.provider === provider)?.source ?? "missing";
    return {
      supported,
      keys: { openai: sourceOf("openai"), claude: sourceOf("claude") },
      provider: keys[0]?.provider ?? null,
      accessibility: state === "granted" || state === "denied" ? state : "unknown",
    };
  });
  server.handle(saveKeyRpc, async ({ provider, apiKey }) => {
    await saveKey(provider, apiKey);
    return {};
  });
  server.handle(openAccessibilityRpc, async () => {
    if (programsDir()) await runProgram("/usr/bin/open", [ACCESSIBILITY_PAGE], { timeout: 10_000 });
    return {};
  });
  return () => {};
}
