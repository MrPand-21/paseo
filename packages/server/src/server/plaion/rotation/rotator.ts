import type { ProviderSwitchCause } from "@getpaseo/protocol/plaion/rotation";
import type { Logger } from "pino";
import type { FailedForegroundTurn, TurnFailureVerdict } from "../../agent/agent-manager.js";
import type { HoldStore } from "./holds.js";
import {
  decideRotation,
  decideWake,
  holdForLimit,
  pickStartAccount,
  type Candidate,
  type Hold,
  type RotationDecision,
  type UsageWindow,
} from "./policy.js";
import { mergeUsage } from "./usage.js";
import type { Wait, WaitStore } from "./waits.js";

/**
 * Where one agent stands with rotation. An agent with no entry is idle. `waiting` is an agent
 * parked until `until` for the account `on`; `waking` is that agent while its wake is decided.
 */
export type AgentRotation =
  | { phase: "idle" }
  | { phase: "rotating"; from: string }
  | { phase: "waiting"; on: string; until: string; attempt: number }
  | { phase: "waking"; from: string; attempt: number }
  | { phase: "continued"; from: string; to: string }
  | { phase: "exhausted" };

export type RotationEvent =
  | { type: "limit_failed"; provider: string }
  | { type: "moved"; to: string }
  | { type: "wait_started"; on: string; until: string }
  | { type: "woke"; from: string }
  | { type: "cancelled" }
  | { type: "exhausted" }
  | { type: "gave_up" }
  | { type: "turn_ended" };

const IDLE: AgentRotation = { phase: "idle" };

/**
 * A limit failure starts a rotation, except on the turn a rotation itself started: that turn is
 * the one retry its failed turn gets, so its failure ends the rotation instead. A wait starts from
 * a rotation that found no free account, from a wake that found none either, or from a saved wait
 * after a restart. The user acting on a parked agent cancels its wait and nothing else.
 */
export function advanceRotation(state: AgentRotation, event: RotationEvent): AgentRotation {
  switch (event.type) {
    case "limit_failed":
      return state.phase === "continued" ? IDLE : { phase: "rotating", from: event.provider };
    case "moved":
      return state.phase === "rotating" || state.phase === "waking"
        ? { phase: "continued", from: state.from, to: event.to }
        : state;
    case "wait_started": {
      if (state.phase !== "rotating" && state.phase !== "waking" && state.phase !== "idle") {
        return state;
      }
      const attempt = state.phase === "waking" ? state.attempt + 1 : 1;
      return { phase: "waiting", on: event.on, until: event.until, attempt };
    }
    case "woke":
      return state.phase === "waiting"
        ? { phase: "waking", from: event.from, attempt: state.attempt }
        : state;
    case "cancelled":
      return isParked(state) ? IDLE : state;
    case "exhausted":
      return state.phase === "rotating" ? { phase: "exhausted" } : state;
    case "gave_up":
      return IDLE;
    case "turn_ended":
      return state.phase === "continued" ? IDLE : state;
  }
}

function isParked(state: AgentRotation): boolean {
  return state.phase === "waiting" || state.phase === "waking";
}

/** A reset is given this long to reach the usage readings before the agent continues. */
export const WAKE_MARGIN_MS = 60_000;
/** A wake that finds no free account waits again, up to this many waits for one failed turn. */
export const MAX_WAITS = 3;
// A wait that is already due when the daemon starts lets the providers come up first.
const RESTORE_GRACE_MS = 10_000;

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

/** A continue turn on the account the agent is already on. */
export type RotationResume = Pick<RotationMove, "agentId" | "prompt" | "onContinued">;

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
  resume: (resume: RotationResume) => Promise<void>;
  waits: WaitStore;
  /** Runs `run` once at `at`. Returns a function that calls it off. */
  schedule: (at: Date, run: () => void) => () => void;
  /** The account the agent is on, `null` when the agent is archived or gone. */
  agentProvider: (agentId: string) => Promise<string | null>;
  /** Puts the line that says what the agent waits for on its timeline. */
  announceWait: (agentId: string, message: string, cause: ProviderSwitchCause) => Promise<void>;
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
  /** The user sent the agent a message or stopped it, which ends a wait. */
  onUserActed(agentId: string): void;
  /** Takes up the waits saved before a restart. */
  restore(): Promise<void>;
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
  // What a parked agent's wake needs: the failure it stands for, its model, and its timer.
  const parked = new Map<string, { failure: Failure; model: string | null; disarm: () => void }>();
  const acquire = createLock();

  const phaseOf = (agentId: string): AgentRotation => states.get(agentId) ?? IDLE;
  const transition = (agentId: string, event: RotationEvent): void => {
    const previous = phaseOf(agentId);
    const next = advanceRotation(previous, event);
    if (next.phase === "idle") states.delete(agentId);
    else states.set(agentId, next);
    if (isParked(previous) && !isParked(next)) unpark(agentId);
  };
  const unpark = (agentId: string): void => {
    parked.get(agentId)?.disarm();
    parked.delete(agentId);
    deps.waits.remove(agentId).catch((error: unknown) => {
      deps.logger.warn({ err: error, agentId }, "Could not remove a saved rotation wait");
    });
  };
  const labelOf = (provider: string): string =>
    deps.accounts().find((account) => account.provider === provider)?.label ?? provider;
  const siblingsOf = (provider: string): RotationAccount[] => {
    const accounts = deps.accounts();
    const base = accounts.find((account) => account.provider === provider)?.base;
    return accounts.filter((account) => account.base === base);
  };
  const toCandidates = (
    siblings: readonly RotationAccount[],
    settings: RotationSettings,
    usage: readonly (UsageWindow[] | null)[],
    holds: readonly Hold[],
  ): Candidate[] =>
    siblings.map((account, index) => ({
      provider: account.provider,
      base: account.base,
      enabled: account.enabled,
      excluded: settings.exclude.includes(account.provider),
      usage: usage[index] ?? null,
      hold: holds.find((hold) => hold.provider === account.provider) ?? null,
    }));
  const readUsage = async (
    siblings: readonly RotationAccount[],
    agent: { agentId: string; provider: string; model: string | null },
  ): Promise<(UsageWindow[] | null)[]> => {
    const usage = await deps.usage(
      siblings.map((account) => ({ provider: account.provider, model: agent.model })),
    );
    const own = siblings.findIndex((account) => account.provider === agent.provider);
    if (own >= 0) usage[own] = mergeUsage(usage[own] ?? null, observed.get(agent.agentId) ?? null);
    return usage;
  };

  async function decide(
    turn: FailedForegroundTurn,
    settings: RotationSettings,
  ): Promise<{ decision: RotationDecision; hold: Hold | null }> {
    const now = deps.now();
    const siblings = siblingsOf(turn.provider);
    const candidatesWith = (usage: (UsageWindow[] | null)[], holds: readonly Hold[]): Candidate[] =>
      toCandidates(siblings, settings, usage, holds);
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

    const usage = await readUsage(siblings, turn);
    const failedIndex = siblings.findIndex((account) => account.provider === turn.provider);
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

  async function giveUp(agentId: string, failure: Failure, notice: string): Promise<void> {
    transition(agentId, { type: "gave_up" });
    await deps.publishFailure(agentId, failure, notice).catch((error: unknown) => {
      deps.logger.error(
        { err: error, agentId },
        "Failed to publish a usage limit failure after rotation gave up",
      );
    });
  }

  /** Continues the agent on `to`: a switch, or a plain turn when it is already there. */
  async function move(
    agent: { agentId: string; provider: string; failure: Failure },
    to: string,
    hold: Hold | null,
  ): Promise<void> {
    const { agentId, provider: from } = agent;
    const cause: ProviderSwitchCause = {
      kind: "usage_limit",
      window: hold?.window ?? "unknown",
      ...(hold && hold.window !== "unknown" ? { resetsAt: hold.until } : {}),
    };
    const onContinued = () => transition(agentId, { type: "moved", to });
    try {
      if (to === from) {
        await deps.resume({ agentId, prompt: resumePrompt(), onContinued });
      } else {
        const prompt = continuePrompt(deps.backgroundCommands(agentId));
        await deps.move({ agentId, to, prompt, cause, onContinued });
      }
      deps.logger.info(
        { agentId, from, to, ...cause },
        "Continued agent on an account with usage left after a usage limit",
      );
    } catch (error) {
      // A wait the user ended while its wake was under way is over; nothing is published for it.
      if (phaseOf(agentId).phase === "idle") return;
      deps.logger.warn(
        { err: error, agentId, from, to },
        "Rotation could not continue the agent after a usage limit",
      );
      const reason = error instanceof Error ? error.message : String(error);
      await giveUp(agentId, agent.failure, `Could not continue on ${labelOf(to)}: ${reason}`);
    }
  }

  function arm(agentId: string, at: Date, wait: { failure: Failure; model: string | null }): void {
    parked.get(agentId)?.disarm();
    const disarm = deps.schedule(at, () => void wake(agentId));
    parked.set(agentId, { ...wait, disarm });
  }

  async function park(
    agent: { agentId: string; model: string | null; failure: Failure },
    firstFree: { provider: string; at: string },
  ): Promise<void> {
    const { agentId, model, failure } = agent;
    const until = new Date(Date.parse(firstFree.at) + WAKE_MARGIN_MS).toISOString();
    transition(agentId, { type: "wait_started", on: firstFree.provider, until });
    if (phaseOf(agentId).phase !== "waiting") return;
    arm(agentId, new Date(until), { failure, model });
    const account = labelOf(firstFree.provider);
    const time = describeTime(firstFree.at, deps.now(), deps.timeZone);
    deps.logger.info({ agentId, provider: firstFree.provider, until }, "Agent waits for usage");
    try {
      await deps.waits.save({ agentId, provider: firstFree.provider, until, model });
      await deps.announceWait(agentId, `Waiting for usage reset at ${time} on ${account}`, {
        kind: "usage_wait",
        resetsAt: firstFree.at,
        account,
      });
    } catch (error) {
      deps.logger.warn({ err: error, agentId }, "Could not save or announce a rotation wait");
    }
  }

  async function wake(agentId: string): Promise<void> {
    const release = await acquire();
    let handedOff = false;
    try {
      const waited = phaseOf(agentId);
      const record = parked.get(agentId);
      if (waited.phase !== "waiting" || !record) return;
      const { failure, model } = record;
      const from = await deps.agentProvider(agentId);
      if (phaseOf(agentId) !== waited) return;
      if (!from) {
        transition(agentId, { type: "cancelled" });
        return;
      }
      transition(agentId, { type: "woke", from });
      const settings = await deps.settings();
      const now = deps.now();
      const siblings = siblingsOf(from);
      const usage = await readUsage(siblings, { agentId, provider: from, model });
      const holds = await deps.holds.active(now);
      if (phaseOf(agentId).phase !== "waking") return;
      const decision = settings.enabled
        ? decideWake({
            failed: from,
            awaited: waited.on,
            model,
            now,
            capPercent: settings.capPercent,
            candidates: toCandidates(siblings, settings, usage, holds),
          })
        : null;
      if (decision?.kind === "continue") {
        handedOff = true;
        const hold = holds.find((entry) => entry.provider === from) ?? null;
        void move({ agentId, provider: from, failure }, decision.on, hold).finally(release);
        return;
      }
      if (decision?.kind === "exhausted" && decision.firstFree && waited.attempt < MAX_WAITS) {
        await park({ agentId, model, failure }, decision.firstFree);
        return;
      }
      await giveUp(
        agentId,
        failure,
        decision?.kind === "exhausted"
          ? exhaustedNotice(decision, from)
          : `Account rotation is off for ${labelOf(from)}, so the agent stops at its usage limit.`,
      );
    } catch (error) {
      deps.logger.warn({ err: error, agentId }, "Rotation could not wake a waiting agent");
      const failure = parked.get(agentId)?.failure;
      if (failure) await giveUp(agentId, failure, "The wait for a usage reset could not finish.");
    } finally {
      if (!handedOff) release();
    }
  }

  return {
    phaseOf,
    labelOf,
    async pickStartAccount(preferred, model) {
      try {
        const settings = await deps.settings();
        if (!settings.enabled) return preferred;
        const siblings = siblingsOf(preferred);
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
          candidates: toCandidates(siblings, settings, usage, holds),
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
    onUserActed: (agentId) => transition(agentId, { type: "cancelled" }),
    forget: (agentId) => {
      transition(agentId, { type: "cancelled" });
      states.delete(agentId);
      observed.delete(agentId);
    },
    async restore() {
      const earliest = deps.now().getTime() + RESTORE_GRACE_MS;
      for (const wait of await deps.waits.all()) {
        if (phaseOf(wait.agentId).phase !== "idle") continue;
        transition(wait.agentId, { type: "wait_started", on: wait.provider, until: wait.until });
        arm(wait.agentId, new Date(Math.max(Date.parse(wait.until), earliest)), {
          failure: restoredFailure(wait),
          model: wait.model,
        });
      }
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
          const { firstFree } = decision;
          if (firstFree && !retrySpent) {
            const agent = { agentId: turn.agentId, model: turn.model, failure: turn.event };
            return { kind: "take_over", start: () => void park(agent, firstFree) };
          }
          transition(turn.agentId, { type: "exhausted" });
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
            void move({ ...turn, failure: turn.event }, decision.to, hold).finally(release);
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

type Failure = FailedForegroundTurn["event"];

// The failed turn's own event does not outlive the daemon, so a restored wait stands for this one.
function restoredFailure(wait: Wait): Failure {
  return {
    type: "turn_failed",
    provider: wait.provider,
    error: "The account reached its usage limit.",
    code: "rate_limit",
  };
}

export function resumePrompt(): string {
  return "The previous turn stopped because this account reached its usage limit. The limit has reset. Continue where you left off.";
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
