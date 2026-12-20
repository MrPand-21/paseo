import type { ProviderSwitchCause } from "@getpaseo/protocol/plaion/rotation";
import type { Logger } from "pino";
import type { FailedForegroundTurn, TurnFailureVerdict } from "../../agent/agent-manager.js";
import type { HoldStore } from "./holds.js";
import {
  decideRotation,
  holdForLimit,
  pickStartAccount,
  type Candidate,
  type Hold,
  type RotationDecision,
  type UsageWindow,
} from "./policy.js";
import { mergeUsage } from "./usage.js";

/** Where one agent stands with rotation. An agent with no entry is idle. */
export type AgentRotation =
  | { phase: "idle" }
  | { phase: "rotating"; from: string }
  | { phase: "continued"; from: string; to: string }
  | { phase: "exhausted"; firstFree?: { provider: string; at: string } };

export type RotationEvent =
  | { type: "limit_failed"; provider: string }
  | { type: "moved"; to: string }
  | { type: "exhausted"; firstFree?: { provider: string; at: string } }
  | { type: "gave_up" }
  | { type: "turn_ended" };

const IDLE: AgentRotation = { phase: "idle" };

/**
 * A limit failure starts a rotation, except on the turn a rotation itself started: that turn is
 * the one retry its failed turn gets, so its failure ends the rotation instead.
 */
export function advanceRotation(state: AgentRotation, event: RotationEvent): AgentRotation {
  switch (event.type) {
    case "limit_failed":
      return state.phase === "continued" ? IDLE : { phase: "rotating", from: event.provider };
    case "moved":
      return state.phase === "rotating"
        ? { phase: "continued", from: state.from, to: event.to }
        : state;
    case "exhausted":
      return state.phase === "rotating"
        ? { phase: "exhausted", ...(event.firstFree ? { firstFree: event.firstFree } : {}) }
        : state;
    case "gave_up":
      return IDLE;
    case "turn_ended":
      return state.phase === "continued" ? IDLE : state;
  }
}

export interface RotationSettings {
  enabled: boolean;
  /** Provider ids that never receive a rotated agent. */
  exclude: readonly string[];
  capPercent: number;
}

export interface RotationAccount {
  provider: string;
  base: string;
  enabled: boolean;
  label: string;
}

export interface RotationMove {
  agentId: string;
  to: string;
  prompt: string;
  cause: ProviderSwitchCause;
  /** Call once the agent is on the target, before its first turn there starts. */
  onContinued: () => void;
}

export interface RotatorDeps {
  logger: Logger;
  now: () => Date;
  /** IANA zone for the times in timeline lines. The host's own when left out. */
  timeZone?: string;
  settings: () => Promise<RotationSettings>;
  accounts: () => RotationAccount[];
  /** One reading per target, `null` where the account's usage is unknown. */
  usage: (
    targets: readonly { provider: string; model: string | null }[],
  ) => Promise<(UsageWindow[] | null)[]>;
  holds: HoldStore;
  /** The background commands the agent runs now, which a switch stops. */
  backgroundCommands: (agentId: string) => string[];
  move: (move: RotationMove) => Promise<void>;
  publishFailure: (
    agentId: string,
    event: FailedForegroundTurn["event"],
    notice: string,
  ) => Promise<void>;
}

export interface Rotator {
  onTurnFailed(turn: FailedForegroundTurn): Promise<TurnFailureVerdict>;
  /** The latest usage the agent's own provider reported while working. */
  observeUsage(agentId: string, windows: UsageWindow[]): void;
  /** A turn of the agent ended and every subscriber was told how. */
  onTurnEnded(agentId: string): void;
  forget(agentId: string): void;
  phaseOf(agentId: string): AgentRotation;
  /** The login of `preferred`'s provider a new agent on `model` should start on. */
  pickStartAccount(preferred: string, model: string | null): Promise<string>;
  labelOf(provider: string): string;
}

const PUBLISH: TurnFailureVerdict = { kind: "publish" };

export function createRotator(deps: RotatorDeps): Rotator {
  const states = new Map<string, AgentRotation>();
  const observed = new Map<string, UsageWindow[]>();
  const acquire = createLock();

  const phaseOf = (agentId: string): AgentRotation => states.get(agentId) ?? IDLE;
  const transition = (agentId: string, event: RotationEvent): void => {
    const next = advanceRotation(phaseOf(agentId), event);
    if (next.phase === "idle") states.delete(agentId);
    else states.set(agentId, next);
  };
  const labelOf = (provider: string): string =>
    deps.accounts().find((account) => account.provider === provider)?.label ?? provider;

  async function decide(
    turn: FailedForegroundTurn,
    settings: RotationSettings,
  ): Promise<{ decision: RotationDecision; hold: Hold | null }> {
    const now = deps.now();
    const accounts = deps.accounts();
    const base = accounts.find((account) => account.provider === turn.provider)?.base;
    const siblings = accounts.filter((account) => account.base === base);
    const candidatesWith = (usage: (UsageWindow[] | null)[], holds: readonly Hold[]): Candidate[] =>
      siblings.map((account, index) => ({
        provider: account.provider,
        base: account.base,
        enabled: account.enabled,
        excluded: settings.exclude.includes(account.provider),
        usage: usage[index] ?? null,
        hold: holds.find((hold) => hold.provider === account.provider) ?? null,
      }));
    const question = {
      failed: turn.provider,
      model: turn.model,
      now,
      capPercent: settings.capPercent,
    };

    // Whether there is any other account is known before usage is read, so a host with one
    // account publishes its failure without waiting for a usage fetch.
    const withoutReadings = decideRotation({ ...question, candidates: candidatesWith([], []) });
    if (withoutReadings.kind === "off") return { decision: withoutReadings, hold: null };

    const usage = await deps.usage(
      siblings.map((account) => ({ provider: account.provider, model: turn.model })),
    );
    const failedIndex = siblings.findIndex((account) => account.provider === turn.provider);
    usage[failedIndex] = mergeUsage(usage[failedIndex] ?? null, observed.get(turn.agentId) ?? null);
    const hold = await deps.holds.place(
      holdForLimit({
        provider: turn.provider,
        usage: usage[failedIndex] ?? null,
        model: turn.model,
        now,
        capPercent: settings.capPercent,
      }),
      now,
    );
    const holds = await deps.holds.active(now);
    return {
      decision: decideRotation({ ...question, candidates: candidatesWith(usage, holds) }),
      hold,
    };
  }

  function exhaustedNotice(
    decision: Extract<RotationDecision, { kind: "exhausted" }>,
    failed: string,
  ): string {
    if (!decision.firstFree) {
      return `No other account has a usage reading under its limit, so the agent stays on ${labelOf(failed)}.`;
    }
    const at = describeTime(decision.firstFree.at, deps.now(), deps.timeZone);
    return `No other account is free right now. ${labelOf(decision.firstFree.provider)} frees first, at ${at}.`;
  }

  async function move(turn: FailedForegroundTurn, to: string, hold: Hold | null): Promise<void> {
    const cause: ProviderSwitchCause = {
      kind: "usage_limit",
      window: hold?.window ?? "unknown",
      ...(hold && hold.window !== "unknown" ? { resetsAt: hold.until } : {}),
    };
    try {
      await deps.move({
        agentId: turn.agentId,
        to,
        prompt: continuePrompt(deps.backgroundCommands(turn.agentId)),
        cause,
        onContinued: () => transition(turn.agentId, { type: "moved", to }),
      });
      deps.logger.info(
        { agentId: turn.agentId, from: turn.provider, to, ...cause },
        "Rotated agent to another account at a usage limit",
      );
    } catch (error) {
      deps.logger.warn(
        { err: error, agentId: turn.agentId, from: turn.provider, to },
        "Rotation could not continue the agent on another account",
      );
      transition(turn.agentId, { type: "gave_up" });
      const reason = error instanceof Error ? error.message : String(error);
      await deps
        .publishFailure(turn.agentId, turn.event, `Could not continue on ${labelOf(to)}: ${reason}`)
        .catch((publishError: unknown) => {
          deps.logger.error(
            { err: publishError, agentId: turn.agentId },
            "Failed to publish a usage limit failure after rotation gave up",
          );
        });
    }
  }

  return {
    phaseOf,
    labelOf,
    async pickStartAccount(preferred, model) {
      try {
        const settings = await deps.settings();
        if (!settings.enabled) return preferred;
        const accounts = deps.accounts();
        const base = accounts.find((account) => account.provider === preferred)?.base;
        const siblings = accounts.filter((account) => account.base === base);
        if (siblings.length < 2) return preferred;
        const now = deps.now();
        const usage = await deps.usage(
          siblings.map((account) => ({ provider: account.provider, model })),
        );
        const holds = await deps.holds.active(now);
        return pickStartAccount({
          preferred,
          model,
          now,
          capPercent: settings.capPercent,
          candidates: siblings.map((account, index) => ({
            provider: account.provider,
            base: account.base,
            enabled: account.enabled,
            excluded: settings.exclude.includes(account.provider),
            usage: usage[index] ?? null,
            hold: holds.find((hold) => hold.provider === account.provider) ?? null,
          })),
        });
      } catch (error) {
        deps.logger.warn({ err: error, preferred }, "Could not pick a start account");
        return preferred;
      }
    },
    observeUsage: (agentId, windows) => {
      if (windows.length > 0) observed.set(agentId, windows);
    },
    onTurnEnded: (agentId) => transition(agentId, { type: "turn_ended" }),
    forget: (agentId) => {
      states.delete(agentId);
      observed.delete(agentId);
    },
    async onTurnFailed(turn) {
      if (turn.event.code !== "rate_limit") return PUBLISH;
      // One lock from the decision to the start of the turn on the new account: an agent that
      // fails meanwhile sees this one's hold and lands on the same account.
      const release = await acquire();
      let handedOff = false;
      try {
        const settings = await deps.settings();
        if (!settings.enabled) return PUBLISH;
        const retrySpent = phaseOf(turn.agentId).phase === "continued";
        transition(turn.agentId, { type: "limit_failed", provider: turn.provider });
        const { decision, hold } = await decide(turn, settings);
        if (decision.kind === "off") {
          transition(turn.agentId, { type: "gave_up" });
          return PUBLISH;
        }
        if (decision.kind === "exhausted") {
          transition(turn.agentId, { type: "exhausted", firstFree: decision.firstFree });
          return { kind: "publish", notice: exhaustedNotice(decision, turn.provider) };
        }
        if (retrySpent) {
          return {
            kind: "publish",
            notice: `${labelOf(turn.provider)} reached its usage limit right after the switch. One failed turn is retried on one other account, so the agent stops here.`,
          };
        }
        handedOff = true;
        return {
          kind: "take_over",
          start: () => {
            void move(turn, decision.to, hold).finally(release);
          },
        };
      } catch (error) {
        deps.logger.warn(
          { err: error, agentId: turn.agentId, provider: turn.provider },
          "Rotation failed to decide; publishing the usage limit failure",
        );
        transition(turn.agentId, { type: "gave_up" });
        return PUBLISH;
      } finally {
        if (!handedOff) release();
      }
    },
  };
}

export function continuePrompt(stoppedCommands: readonly string[]): string {
  const lines = [
    "The previous turn stopped because this account reached its usage limit. You are now running on another account, in the same conversation. Continue where you left off.",
  ];
  if (stoppedCommands.length > 0) {
    lines.push(
      "",
      "The switch stopped these background commands, and they are no longer running:",
      ...stoppedCommands.map((command) => `- ${command}`),
      "Start again the ones you still need.",
    );
  }
  return lines.join("\n");
}

/** A clock time for a timeline line, with the day when it is not today. */
export function describeTime(at: string, now: Date, timeZone?: string): string {
  const date = new Date(at);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" });
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  if (day.format(date) === day.format(now)) return clock;
  const named = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(date);
  return `${clock} on ${named}`;
}

function createLock(): () => Promise<() => void> {
  let tail: Promise<void> = Promise.resolve();
  return () => {
    const previous = tail;
    let release!: () => void;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    return previous.then(() => release);
  };
}
