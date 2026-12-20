import type { HookCallbackMatcher } from "@anthropic-ai/claude-agent-sdk";
import type { ShellGate } from "./push-guard.js";

/**
 * Plaion fork: the gate as a Claude Code hook. A hook runs before every tool call in every
 * permission mode, and its "ask" reaches the daemon's permission callback in each of them: Bypass
 * by upstream's own tests, and auto by a run against the SDK on 2026-12-20, where a denied ask
 * kept `git push` from running.
 */
export function claudeShellGateMatcher(gate: ShellGate): HookCallbackMatcher {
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
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "ask",
            permissionDecisionReason: reason,
          },
        };
      },
    ],
  };
}
