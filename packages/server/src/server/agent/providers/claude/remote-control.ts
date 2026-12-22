import type { Query, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { Logger } from "pino";
import {
  REMOTE_IDLE_LIMIT_MS,
  remoteWakeHolds,
  type RemoteWakeHolds,
} from "../../../plaion/remote-wake-holds.js";

/** The SDK ships this call without declaring it. */
interface RemoteControlQuery {
  enableRemoteControl(
    enabled: boolean,
    name?: string,
    options?: { keepSessionOnExit?: boolean },
  ): Promise<{ session_url?: string } | undefined>;
}

export function readRemoteControl(query: Query): RemoteControlQuery | null {
  const candidate = query as unknown as Partial<RemoteControlQuery>;
  return typeof candidate.enableRemoteControl === "function"
    ? (candidate as RemoteControlQuery)
    : null;
}

interface ClaudeRemoteControlOptions {
  key: string;
  logger: Pick<Logger, "info" | "warn">;
  onLost(reason: string | undefined): void;
  holds?: RemoteWakeHolds;
  now?: () => number;
}

/**
 * Connects one chat's Claude process to claude.ai, so the chat can continue in the Claude app.
 * The link belongs to the process: Claude Code records it in the transcript and picks the same
 * one up when the conversation resumes in a new process.
 */
export class ClaudeRemoteControl {
  private attached: Query | null = null;
  private working = false;
  private lastActiveAt = 0;
  private readonly holds: RemoteWakeHolds;
  private readonly now: () => number;

  constructor(private readonly options: ClaudeRemoteControlOptions) {
    this.holds = options.holds ?? remoteWakeHolds;
    this.now = options.now ?? Date.now;
  }

  async enable(query: Query, name: string | undefined): Promise<void> {
    const remote = readRemoteControl(query);
    if (!remote) throw new Error("This Claude Code version does not support Remote Control");
    this.attached = query;
    try {
      const result = await remote.enableRemoteControl(true, name, { keepSessionOnExit: true });
      if (this.attached !== query) return;
      this.lastActiveAt = this.now();
      this.publish();
      this.options.logger.info({ url: result?.session_url }, "Claude Remote Control is on");
    } catch (error) {
      this.release(query);
      throw error;
    }
  }

  async disable(query: Query): Promise<void> {
    if (this.attached !== query) return;
    this.release(query);
    await readRemoteControl(query)?.enableRemoteControl(false);
  }

  isAttachedTo(query: Query): boolean {
    return this.attached === query;
  }

  /** Forgets the process without contacting it. Omit `query` when the chat itself closes. */
  release(query?: Query | null): void {
    if (query && this.attached !== query) return;
    this.attached = null;
    this.holds.delete(this.options.key);
  }

  observe(message: SDKMessage): void {
    const { type, subtype, state, detail } = message as {
      type: string;
      subtype?: string;
      state?: string;
      detail?: string;
    };
    if (type !== "system" || subtype !== "bridge_state" || state !== "failed") return;
    this.options.logger.warn({ detail }, "Claude Remote Control disconnected");
    this.release();
    this.options.onLost(detail);
  }

  setWorking(working: boolean): void {
    this.working = working;
    this.lastActiveAt = this.now();
    if (this.holds.has(this.options.key)) this.publish();
  }

  /** Whether a phone may still come back to this chat, so its process should stay. */
  isInUse(): boolean {
    return (
      this.holds.has(this.options.key) && this.now() - this.lastActiveAt < REMOTE_IDLE_LIMIT_MS
    );
  }

  private publish(): void {
    this.holds.set(this.options.key, { working: this.working, lastActiveAt: this.lastActiveAt });
  }
}

/**
 * A prompt typed in the Claude app. Claude replays every prompt it takes; the ones Paseo sent
 * carry an id Paseo made, and those of tasks, plugins and other sessions carry another origin.
 */
export function isRemotePrompt(
  message: SDKMessage,
  isOwnMessage: (uuid: string) => boolean,
): boolean {
  if (message.type !== "user" || message.parent_tool_use_id) return false;
  const { uuid, isReplay, origin } = message as {
    uuid?: string;
    isReplay?: boolean;
    origin?: { kind?: string };
  };
  if (!isReplay || !uuid || isOwnMessage(uuid)) return false;
  return origin?.kind === undefined || origin.kind === "human";
}
