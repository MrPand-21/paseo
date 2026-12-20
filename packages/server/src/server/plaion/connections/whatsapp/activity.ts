import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  PlaionConnectionActivityEventSchema,
  PlaionConnectionCountersSchema,
  type PlaionConnectionActivityEvent,
  type PlaionConnectionActivityKind,
  type PlaionConnectionCounters,
  type PlaionConnectionStats,
} from "@getpaseo/protocol/plaion/connections";
import { writeJsonFileAtomic } from "../../../atomic-file.js";

/**
 * Plaion fork: what went through the WhatsApp link. The last events and the counts live in memory
 * and in one small file, so a restart keeps them.
 */

export type ActivityEvent = PlaionConnectionActivityEvent;
export type ActivityKind = PlaionConnectionActivityKind;
export type ActivityCounters = PlaionConnectionCounters;
export type ActivityStats = Pick<
  PlaionConnectionStats,
  "linkedSince" | "lastInAt" | "lastOutAt" | "today" | "total"
>;

export const ACTIVITY_LIMIT = 50;
const PREVIEW_CHARS = 140;

interface KindRule {
  direction: ActivityEvent["direction"];
  counter: keyof ActivityCounters | null;
  /** A run of these is kept as one event with a count, so it cannot push the rest out. */
  merges?: true;
}

const KINDS: Record<ActivityKind, KindRule> = {
  message_in: { direction: "in", counter: "messagesIn" },
  sender_ignored: { direction: "in", counter: null, merges: true },
  question_answered: { direction: "in", counter: "questionsAnswered" },
  agent_started: { direction: "in", counter: "agentsStarted" },
  reply_out: { direction: "out", counter: "messagesOut" },
  summary_sent: { direction: "out", counter: "messagesOut" },
  question_asked: { direction: "out", counter: "messagesOut" },
  message_out: { direction: "out", counter: "messagesOut" },
};

export interface ActivityInput {
  kind: ActivityKind;
  text?: string;
  agentTitle?: string;
  /** True for the owner's own chat and for allowed numbers. Only their words are kept. */
  trusted: boolean;
}

const SavedActivitySchema = z.object({
  events: z.array(PlaionConnectionActivityEventSchema),
  total: PlaionConnectionCountersSchema,
  today: PlaionConnectionCountersSchema,
  day: z.string(),
  linkedSince: z.string().optional(),
  lastInAt: z.string().optional(),
  lastOutAt: z.string().optional(),
});

type SavedActivity = z.infer<typeof SavedActivitySchema>;

function noCounts(): ActivityCounters {
  return { messagesIn: 0, messagesOut: 0, agentsStarted: 0, questionsAnswered: 0 };
}

function empty(): SavedActivity {
  return { events: [], total: noCounts(), today: noCounts(), day: "" };
}

/** The host's calendar day, which is when "today" starts over. */
function dayOf(ms: number): string {
  const date = new Date(ms);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function toPreview(text: string): string {
  const flat = text
    .replace(/\u200B/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
}

export interface ActivityStoreOptions {
  file: string;
  now?: () => number;
  onSaveError?: (err: unknown) => void;
}

export class ActivityStore {
  /** Oldest first. */
  private state = empty();
  private saved: Promise<void> = Promise.resolve();

  constructor(private readonly options: ActivityStoreOptions) {}

  async load(): Promise<void> {
    try {
      const parsed = SavedActivitySchema.safeParse(
        JSON.parse(await readFile(this.options.file, "utf8")),
      );
      if (parsed.success) {
        this.state = { ...parsed.data, events: parsed.data.events.slice(-ACTIVITY_LIMIT) };
      }
    } catch {
      // Nothing saved yet.
    }
  }

  record(input: ActivityInput): void {
    const rule = KINDS[input.kind];
    const now = this.now();
    const at = new Date(now).toISOString();
    this.startDay(now);

    const last = this.state.events.at(-1);
    if (rule.merges && last?.kind === input.kind) {
      last.at = at;
      last.count = (last.count ?? 1) + 1;
    } else {
      const preview = input.trusted && !rule.merges && input.text ? toPreview(input.text) : "";
      this.state.events.push({
        at,
        direction: rule.direction,
        kind: input.kind,
        ...(preview ? { preview } : {}),
        ...(input.agentTitle && !rule.merges ? { agentTitle: input.agentTitle } : {}),
      });
      if (this.state.events.length > ACTIVITY_LIMIT) {
        this.state.events.splice(0, this.state.events.length - ACTIVITY_LIMIT);
      }
    }

    if (rule.counter) {
      this.state.total[rule.counter] += 1;
      this.state.today[rule.counter] += 1;
    }
    if (input.kind === "message_in") this.state.lastInAt = at;
    if (rule.counter === "messagesOut") this.state.lastOutAt = at;
    this.save();
  }

  /** Keeps the first time, so a reconnect does not move "linked since". */
  markLinked(): void {
    if (this.state.linkedSince) return;
    this.state.linkedSince = new Date(this.now()).toISOString();
    this.save();
  }

  /** Newest first. */
  recent(): ActivityEvent[] {
    return this.state.events.toReversed();
  }

  stats(): ActivityStats {
    const { linkedSince, lastInAt, lastOutAt, total, today, day } = this.state;
    return {
      ...(linkedSince ? { linkedSince } : {}),
      ...(lastInAt ? { lastInAt } : {}),
      ...(lastOutAt ? { lastOutAt } : {}),
      today: day === dayOf(this.now()) ? { ...today } : noCounts(),
      total: { ...total },
    };
  }

  /** Forgets everything, for when the link goes away. */
  clear(): void {
    this.state = empty();
    this.enqueue(() => rm(this.options.file, { force: true }));
  }

  /** Resolves once everything recorded so far is on disk. */
  flush(): Promise<void> {
    return this.saved;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private startDay(now: number): void {
    const day = dayOf(now);
    if (this.state.day === day) return;
    this.state.day = day;
    this.state.today = noCounts();
  }

  private save(): void {
    this.enqueue(async () => {
      await mkdir(path.dirname(this.options.file), { recursive: true });
      await writeJsonFileAtomic(this.options.file, this.state);
    });
  }

  // One write at a time, in order, so a later state never lands under an earlier one.
  private enqueue(write: () => Promise<void>): void {
    this.saved = this.saved.then(write).catch((err: unknown) => this.options.onSaveError?.(err));
  }
}
