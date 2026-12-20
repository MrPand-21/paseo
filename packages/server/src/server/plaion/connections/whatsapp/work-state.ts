import { execFile } from "node:child_process";
import type { WorkState } from "./chat.js";

/** Plaion fork: where an agent's work stands, read from git and not from the agent's words. */

const GIT_TIMEOUT_MS = 10_000;

/** Reads the output of `git status --porcelain=v2 --branch`. */
export function parseGitStatus(output: string): WorkState {
  let branch = "(no branch)";
  let ahead: number | null = null;
  let uncommitted = 0;
  for (const line of output.split("\n")) {
    if (line.startsWith("# branch.head ")) {
      branch = line.slice("# branch.head ".length).trim();
    } else if (line.startsWith("# branch.ab ")) {
      ahead = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
    } else if (line && !line.startsWith("#")) {
      uncommitted += 1;
    }
  }
  return { branch, ahead, uncommitted };
}

/** Null when the folder is not a git checkout or git cannot be run. */
export function readWorkState(cwd: string): Promise<WorkState | null> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["status", "--porcelain=v2", "--branch"],
      { cwd, timeout: GIT_TIMEOUT_MS, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } },
      (error, stdout) => resolve(error ? null : parseGitStatus(stdout)),
    );
  });
}
