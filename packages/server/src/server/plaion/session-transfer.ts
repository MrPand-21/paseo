import { cp, stat } from "node:fs/promises";
import path from "node:path";
import { claudeTranscriptPath } from "../agent/providers/claude/project-dir.js";

export interface SessionTransferInput {
  sourceConfigDir: string;
  targetConfigDir: string;
  cwd: string;
  sessionId: string;
}

export type SessionTransferResult =
  | { kind: "copied"; files: string[] }
  | { kind: "missing"; reason: string };

const TRANSCRIPT_EXTENSION = ".jsonl";

// Claude Code keeps one conversation in three places under its config dir: the transcript
// `projects/<cwd slug>/<id>.jsonl`, the folder beside it (`subagents/`, `tool-results/`) and the
// file checkpoints in `file-history/<id>/`. Resume under another config dir needs the transcript
// at the same relative path; the other two keep subagent history and file rewind working there.
export async function transferClaudeSession(
  input: SessionTransferInput,
): Promise<SessionTransferResult> {
  if (!/^[A-Za-z0-9_-]+$/.test(input.sessionId)) {
    return { kind: "missing", reason: "session id is not a file name" };
  }
  const sourceRoot = path.resolve(input.sourceConfigDir);
  const targetRoot = path.resolve(input.targetConfigDir);
  const transcript = await claudeTranscriptPath({
    cwd: input.cwd,
    sessionId: input.sessionId,
    configDir: sourceRoot,
  });
  if (!(await isFile(transcript))) {
    return { kind: "missing", reason: `no transcript at ${transcript}` };
  }
  if (sourceRoot === targetRoot) {
    return { kind: "copied", files: [] };
  }

  const carried = [
    path.join(sourceRoot, "file-history", input.sessionId),
    transcript.slice(0, -TRANSCRIPT_EXTENSION.length),
    transcript,
  ];
  const files: string[] = [];
  for (const source of carried) {
    const target = path.join(targetRoot, path.relative(sourceRoot, source));
    if (await copyIfPresent(source, target)) files.push(target);
  }
  return { kind: "copied", files };
}

async function copyIfPresent(source: string, target: string): Promise<boolean> {
  try {
    await cp(source, target, { recursive: true, force: true });
    return true;
  } catch (error) {
    if (isMissing(error) && !(await exists(source))) return false;
    throw error;
  }
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}
