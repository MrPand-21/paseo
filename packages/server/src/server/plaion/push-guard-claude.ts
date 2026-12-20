import type { HookCallbackMatcher } from "@anthropic-ai/claude-agent-sdk";
import { canAskInMode, type ShellGate } from "./push-guard.js";

/**
 * Plaion fork: the gate as a Claude Code hook. A hook runs before every tool call in every
 * permission mode, and its "ask" reaches the daemon's permission callback even in Bypass.
 */
export function claudeShellGateMatcher(gate: ShellGate, mode: () => string): HookCallbackMatcher {
  return {
    hooks: [
      async (input) => {
        if (input.hook_event_name !== "PreToolUse") return {};
        const command = (input.tool_input as { command?: unknown } | null)?.command;
        if (typeof command !== "string") return {};
        let reason: string | null;
        try {
          reason = gate(command);
        } catch {
          reason = "Started from WhatsApp: this command could not be checked.";
        }
        if (!reason) return {};
        const ask = canAskInMode("claude", mode());
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: ask ? "ask" : "deny",
            permissionDecisionReason: ask
              ? reason
              : `${reason} The owner cannot be asked in this mode, so the command did not run. Finish without it and say that it is still to do.`,
          },
        };
      },
    ],
  };
}
