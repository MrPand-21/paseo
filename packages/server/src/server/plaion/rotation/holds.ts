import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { writePrivateFileAtomic } from "../../private-files.js";
import { isHoldActive, type Hold } from "./policy.js";

const HOLDS_FILE = "rotation-holds.json";

const HoldSchema = z.object({
  provider: z.string(),
  until: z.string(),
  window: z.enum(["five_hour", "weekly", "weekly_model", "unknown"]),
  source: z.enum(["rotation", "manual"]),
});

const HoldsFileSchema = z.object({
  version: z.literal(1),
  holds: z.array(HoldSchema),
});

export interface HoldStore {
  /** The holds still in force at `now`, one per account. */
  active(now: Date): Promise<Hold[]>;
  /**
   * Saves a hold and returns the one now in force for its account. A rotation hold never replaces
   * a manual hold that is still running, and never shortens a running one of its own.
   */
  place(hold: Hold, now: Date): Promise<Hold>;
  /** Removes the account's hold. Rotation can lift only its own. */
  lift(provider: string, by: Hold["source"]): Promise<void>;
}

export function holdsFilePath(paseoHome: string): string {
  return path.join(paseoHome, HOLDS_FILE);
}

export function createHoldStore(options: {
  file: string;
  onUnreadable?: (error: unknown) => void;
}): HoldStore {
  // One writer at a time: every operation reads the file, so they queue behind each other.
  let tail: Promise<unknown> = Promise.resolve();
  const queued = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = tail.then(operation, operation);
    tail = next.catch(() => undefined);
    return next;
  };

  const read = async (): Promise<Hold[]> => {
    let raw: string;
    try {
      raw = await readFile(options.file, "utf-8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    try {
      return HoldsFileSchema.parse(JSON.parse(raw)).holds;
    } catch (error) {
      options.onUnreadable?.(error);
      return [];
    }
  };

  const write = (holds: Hold[]): Promise<void> =>
    writePrivateFileAtomic(options.file, `${JSON.stringify({ version: 1, holds }, null, 2)}\n`);

  return {
    active: (now) => queued(async () => (await read()).filter((hold) => isHoldActive(hold, now))),
    place: (hold, now) =>
      queued(async () => {
        const holds = await read();
        const current = holds.find((entry) => entry.provider === hold.provider);
        if (current && hold.source === "rotation" && isHoldActive(current, now)) {
          if (current.source === "manual") return current;
          if (Date.parse(current.until) >= Date.parse(hold.until)) return current;
        }
        const kept = holds.filter(
          (entry) => entry.provider !== hold.provider && isHoldActive(entry, now),
        );
        await write([...kept, hold]);
        return hold;
      }),
    lift: (provider, by) =>
      queued(async () => {
        const holds = await read();
        const kept = holds.filter(
          (entry) =>
            entry.provider !== provider || (by === "rotation" && entry.source === "manual"),
        );
        if (kept.length !== holds.length) await write(kept);
      }),
  };
}
