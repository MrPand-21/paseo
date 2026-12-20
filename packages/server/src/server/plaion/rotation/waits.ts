import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { writePrivateFileAtomic } from "../../private-files.js";

const WAITS_FILE = "rotation-waits.json";

const WaitSchema = z.object({
  agentId: z.string(),
  provider: z.string(),
  until: z.string(),
  model: z.string().nullable(),
});

const WaitsFileSchema = z.object({
  version: z.literal(1),
  waits: z.array(WaitSchema),
});

/** An agent that waits for `provider` to have usage again and continues there at `until`. */
export type Wait = z.infer<typeof WaitSchema>;

export interface WaitStore {
  all(): Promise<Wait[]>;
  /** Saves the agent's wait in place of the one it had. */
  save(wait: Wait): Promise<void>;
  remove(agentId: string): Promise<void>;
}

export function waitsFilePath(paseoHome: string): string {
  return path.join(paseoHome, WAITS_FILE);
}

export function createWaitStore(options: {
  file: string;
  onUnreadable?: (error: unknown) => void;
}): WaitStore {
  // One writer at a time: every operation reads the file, so they queue behind each other.
  let tail: Promise<unknown> = Promise.resolve();
  const queued = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = tail.then(operation, operation);
    tail = next.catch(() => undefined);
    return next;
  };

  const read = async (): Promise<Wait[]> => {
    let raw: string;
    try {
      raw = await readFile(options.file, "utf-8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    try {
      return WaitsFileSchema.parse(JSON.parse(raw)).waits;
    } catch (error) {
      options.onUnreadable?.(error);
      return [];
    }
  };

  const write = (waits: Wait[]): Promise<void> =>
    writePrivateFileAtomic(options.file, `${JSON.stringify({ version: 1, waits }, null, 2)}\n`);

  return {
    all: () => queued(read),
    save: (wait) =>
      queued(async () => {
        const others = (await read()).filter((entry) => entry.agentId !== wait.agentId);
        await write([...others, wait]);
      }),
    remove: (agentId) =>
      queued(async () => {
        const waits = await read();
        const kept = waits.filter((entry) => entry.agentId !== agentId);
        if (kept.length !== waits.length) await write(kept);
      }),
  };
}
