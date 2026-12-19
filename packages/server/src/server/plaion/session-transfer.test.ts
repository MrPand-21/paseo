import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createTempDirSync } from "../../test-utils/temp-dir.js";
import { claudeProjectDirSync } from "../agent/providers/claude/project-dir.js";
import { transferClaudeSession } from "./session-transfer.js";

const SESSION_ID = "0b3b29a2-0164-4b2e-8774-fbec3fc1b3ec";

function tempDir(prefix: string): string {
  return createTempDirSync(prefix);
}

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function setup() {
  const sourceConfigDir = tempDir("transfer-source-");
  const targetConfigDir = tempDir("transfer-target-");
  const cwd = tempDir("transfer-cwd-");
  const project = (configDir: string) => claudeProjectDirSync(cwd, { configDir });
  return {
    input: { sourceConfigDir, targetConfigDir, cwd, sessionId: SESSION_ID },
    sourceConfigDir,
    targetConfigDir,
    cwd,
    sourceTranscript: path.join(project(sourceConfigDir), `${SESSION_ID}.jsonl`),
    targetTranscript: path.join(project(targetConfigDir), `${SESSION_ID}.jsonl`),
    sourceSessionDir: path.join(project(sourceConfigDir), SESSION_ID),
    targetSessionDir: path.join(project(targetConfigDir), SESSION_ID),
  };
}

describe("transferClaudeSession", () => {
  it("copies the transcript to the same relative path in the target config dir", async () => {
    const s = setup();
    write(s.sourceTranscript, '{"type":"user"}\n');

    const result = await transferClaudeSession(s.input);

    expect(result).toEqual({ kind: "copied", files: [s.targetTranscript] });
    expect(readFileSync(s.targetTranscript, "utf8")).toBe('{"type":"user"}\n');
  });

  it("carries subagent transcripts, tool results and file checkpoints", async () => {
    const s = setup();
    write(s.sourceTranscript, "main\n");
    write(path.join(s.sourceSessionDir, "subagents", "agent-a1.jsonl"), "child\n");
    write(path.join(s.sourceSessionDir, "subagents", "agent-a1.meta.json"), "{}");
    write(path.join(s.sourceSessionDir, "tool-results", "b1.txt"), "output");
    write(path.join(s.sourceConfigDir, "file-history", SESSION_ID, "e196@v1"), "before edit");

    const result = await transferClaudeSession(s.input);

    expect(result.kind).toBe("copied");
    expect(readFileSync(path.join(s.targetSessionDir, "subagents", "agent-a1.jsonl"), "utf8")).toBe(
      "child\n",
    );
    expect(
      readFileSync(path.join(s.targetSessionDir, "subagents", "agent-a1.meta.json"), "utf8"),
    ).toBe("{}");
    expect(readFileSync(path.join(s.targetSessionDir, "tool-results", "b1.txt"), "utf8")).toBe(
      "output",
    );
    expect(
      readFileSync(path.join(s.targetConfigDir, "file-history", SESSION_ID, "e196@v1"), "utf8"),
    ).toBe("before edit");
  });

  it("leaves other sessions of the source alone", async () => {
    const s = setup();
    write(s.sourceTranscript, "main\n");
    const other = path.join(path.dirname(s.sourceTranscript), "other-session.jsonl");
    write(other, "other\n");

    const result = await transferClaudeSession(s.input);

    expect(result).toEqual({ kind: "copied", files: [s.targetTranscript] });
    expect(() =>
      readFileSync(path.join(path.dirname(s.targetTranscript), "other-session.jsonl")),
    ).toThrow();
  });

  it("gives the same result when repeated, and the newer source wins", async () => {
    const s = setup();
    write(s.sourceTranscript, "turn 1\n");
    write(path.join(s.sourceSessionDir, "subagents", "agent-a1.jsonl"), "child\n");

    const first = await transferClaudeSession(s.input);
    const second = await transferClaudeSession(s.input);
    expect(second).toEqual(first);
    expect(readFileSync(s.targetTranscript, "utf8")).toBe("turn 1\n");

    write(s.sourceTranscript, "turn 1\nturn 2\n");
    await transferClaudeSession(s.input);
    expect(readFileSync(s.targetTranscript, "utf8")).toBe("turn 1\nturn 2\n");
  });

  it("finds a transcript that lives under another project folder", async () => {
    const s = setup();
    const moved = path.join(s.sourceConfigDir, "projects", "-old-place", `${SESSION_ID}.jsonl`);
    write(moved, "main\n");

    const result = await transferClaudeSession(s.input);

    const target = path.join(s.targetConfigDir, "projects", "-old-place", `${SESSION_ID}.jsonl`);
    expect(result).toEqual({ kind: "copied", files: [target] });
    expect(readFileSync(target, "utf8")).toBe("main\n");
  });

  it("reports a missing source transcript and writes nothing", async () => {
    const s = setup();

    const result = await transferClaudeSession(s.input);

    expect(result).toMatchObject({ kind: "missing" });
    expect(() => readFileSync(s.targetTranscript)).toThrow();
  });

  it("reports a session id that is not a file name", async () => {
    const s = setup();

    const result = await transferClaudeSession({ ...s.input, sessionId: "../escape" });

    expect(result).toEqual({ kind: "missing", reason: "session id is not a file name" });
  });

  it("copies nothing when both logins share one config dir", async () => {
    const s = setup();
    write(s.sourceTranscript, "main\n");

    const result = await transferClaudeSession({
      ...s.input,
      targetConfigDir: s.sourceConfigDir,
    });

    expect(result).toEqual({ kind: "copied", files: [] });
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "throws when the target config dir cannot be written",
    async () => {
      const s = setup();
      write(s.sourceTranscript, "main\n");
      chmodSync(s.targetConfigDir, 0o500);

      try {
        await expect(transferClaudeSession(s.input)).rejects.toThrow();
      } finally {
        chmodSync(s.targetConfigDir, 0o700);
      }
    },
  );
});
