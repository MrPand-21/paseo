import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/** The folder in Plaion.app with agent-browser and agent-desktop. Unset everywhere else. */
export function programsDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const dir = env.PLAION_COMPUTER_CONTROL_DIR;
  return dir && existsSync(path.join(dir, "agent-desktop")) ? dir : null;
}

export function program(name: "agent-browser" | "agent-desktop"): string {
  const dir = programsDir();
  if (!dir) throw new Error("Computer control ships only with the Plaion app for Mac.");
  return path.join(dir, name);
}

export interface Ran {
  ok: boolean;
  stdout: string;
  message: string;
}

export function runProgram(
  file: string,
  args: string[],
  options: { timeout: number; env?: NodeJS.ProcessEnv },
): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(file, args, { ...options, maxBuffer: 5e7 }, (error, stdout, stderr) =>
      resolve({
        ok: !error,
        stdout,
        message: error ? (stderr || stdout || error.message).trim() : "",
      }),
    );
  });
}
