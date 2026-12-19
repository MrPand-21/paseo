import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createTempDirSync } from "../../test-utils/temp-dir.js";
import { createTestLogger } from "../../test-utils/test-logger.js";
import type {
  AgentClient,
  AgentLaunchContext,
  AgentPersistenceHandle,
  AgentSession,
  AgentSessionConfig,
} from "../agent/agent-sdk-types.js";
import { claudeProjectDirSync } from "../agent/providers/claude/project-dir.js";
import { openSwitchTarget, switchKeptNativeSession } from "./switch-carry-over.js";

const SESSION_ID = "session-1";
const BASES: Record<string, string> = {
  "claude-a": "claude",
  "claude-b": "claude",
  "codex-b": "codex",
};

function tempDir(prefix: string): string {
  return createTempDirSync(prefix);
}

interface Opened {
  how: "created" | "resumed";
  handle?: AgentPersistenceHandle;
  env?: Record<string, string>;
}

function fakeClient(provider: string, configDir: string | null) {
  const opened: Opened[] = [];
  let failResume: Error | null = null;
  const session = (handle: AgentPersistenceHandle | null) =>
    ({ describePersistence: () => handle }) as unknown as AgentSession;
  const client: AgentClient = {
    provider,
    createSession: async (_config: AgentSessionConfig, launchContext?: AgentLaunchContext) => {
      opened.push({ how: "created", env: launchContext?.env });
      return session(null);
    },
    resumeSession: async (
      handle: AgentPersistenceHandle,
      _overrides?: Partial<AgentSessionConfig>,
      launchContext?: AgentLaunchContext,
    ) => {
      if (failResume) throw failResume;
      opened.push({ how: "resumed", handle, env: launchContext?.env });
      return session(handle);
    },
    ...(configDir
      ? {
          resolveUsageLaunch: async () => ({
            command: "claude",
            args: [],
            env: { CLAUDE_CONFIG_DIR: configDir },
          }),
        }
      : {}),
  } as unknown as AgentClient;
  return {
    client,
    opened,
    failResumeWith: (error: Error) => {
      failResume = error;
    },
  };
}

function setup(toProvider: string) {
  const sourceConfigDir = tempDir("carry-source-");
  const targetConfigDir = tempDir("carry-target-");
  const cwd = tempDir("carry-cwd-");
  const source = fakeClient("claude-a", sourceConfigDir);
  const target = fakeClient(toProvider, targetConfigDir);
  const writeSourceTranscript = () => {
    const project = claudeProjectDirSync(cwd, { configDir: sourceConfigDir });
    mkdirSync(project, { recursive: true });
    writeFileSync(path.join(project, `${SESSION_ID}.jsonl`), "main\n");
  };
  const input = {
    fromProvider: "claude-a",
    toProvider,
    adapterOf: (provider: string) => BASES[provider] ?? provider,
    sourceClient: source.client,
    targetClient: target.client,
    fromPersistence: { provider: "claude-a", sessionId: SESSION_ID, metadata: { cwd } },
    cwd,
    launchEnv: { TEAM: "core" },
    config: { provider: toProvider, cwd },
    launchContext: { agentId: "agent-1", env: { TEAM: "core" } },
    logger: createTestLogger(),
  };
  return { input, source, target, targetConfigDir, writeSourceTranscript };
}

describe("openSwitchTarget", () => {
  it("resumes the same session when both providers are logins of Claude", async () => {
    const s = setup("claude-b");
    s.writeSourceTranscript();

    const opened = await openSwitchTarget(s.input);

    expect(opened.carryOver).toEqual({
      kind: "native-resume",
      handle: { provider: "claude-b", sessionId: SESSION_ID, metadata: { cwd: s.input.cwd } },
    });
    expect(opened.session.describePersistence()?.sessionId).toBe(SESSION_ID);
    expect(s.target.opened).toEqual([
      {
        how: "resumed",
        handle: opened.carryOver.kind === "native-resume" ? opened.carryOver.handle : undefined,
        env: { TEAM: "core", CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: "1" },
      },
    ]);
    expect(opened.launchEnv).toEqual({ TEAM: "core", CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: "1" });
  });

  it("summarises when the target runs on another provider family", async () => {
    const s = setup("codex-b");
    s.writeSourceTranscript();

    const opened = await openSwitchTarget(s.input);

    expect(opened.carryOver).toEqual({ kind: "summary" });
    expect(s.target.opened).toEqual([{ how: "created", env: { TEAM: "core" } }]);
    expect(opened.launchEnv).toEqual({ TEAM: "core" });
  });

  it("summarises when the source has no native session yet", async () => {
    const s = setup("claude-b");

    const opened = await openSwitchTarget({ ...s.input, fromPersistence: null });

    expect(opened.carryOver).toEqual({ kind: "summary" });
    expect(s.target.opened.map((entry) => entry.how)).toEqual(["created"]);
  });

  it("falls back to a summary when the source transcript is missing", async () => {
    const s = setup("claude-b");

    const opened = await openSwitchTarget(s.input);

    expect(opened.carryOver).toEqual({ kind: "summary" });
    expect(s.target.opened.map((entry) => entry.how)).toEqual(["created"]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "falls back to a summary when the copy fails",
    async () => {
      const s = setup("claude-b");
      s.writeSourceTranscript();
      chmodSync(s.targetConfigDir, 0o500);

      const opened = await openSwitchTarget(s.input).finally(() =>
        chmodSync(s.targetConfigDir, 0o700),
      );

      expect(opened.carryOver).toEqual({ kind: "summary" });
      expect(s.target.opened).toEqual([{ how: "created", env: { TEAM: "core" } }]);
      expect(opened.launchEnv).toEqual({ TEAM: "core" });
    },
  );

  it("falls back to a summary when the target cannot resume", async () => {
    const s = setup("claude-b");
    s.writeSourceTranscript();
    s.target.failResumeWith(new Error("No conversation found"));

    const opened = await openSwitchTarget(s.input);

    expect(opened.carryOver).toEqual({ kind: "summary" });
    expect(s.target.opened).toEqual([{ how: "created", env: { TEAM: "core" } }]);
  });

  it("summarises when a login has no resolvable config dir", async () => {
    const s = setup("claude-b");
    s.writeSourceTranscript();
    const blind = fakeClient("claude-b", null);

    const opened = await openSwitchTarget({ ...s.input, targetClient: blind.client });

    expect(opened.carryOver).toEqual({ kind: "summary" });
    expect(blind.opened.map((entry) => entry.how)).toEqual(["created"]);
  });
});

describe("switchKeptNativeSession", () => {
  const marker = {
    type: "provider_switch" as const,
    fromProvider: "claude-a",
    toProvider: "claude-b",
    context: { includedItems: 0, truncated: false, charCount: 0, budgetChars: 0 },
  };

  it("is true only for a marker whose two sides name one session", () => {
    expect(switchKeptNativeSession({ ...marker, fromSessionId: "s1", toSessionId: "s1" })).toBe(
      true,
    );
    expect(switchKeptNativeSession({ ...marker, fromSessionId: "s1", toSessionId: "s2" })).toBe(
      false,
    );
    expect(switchKeptNativeSession({ ...marker, fromSessionId: null, toSessionId: null })).toBe(
      false,
    );
    expect(switchKeptNativeSession(undefined)).toBe(false);
  });
});
