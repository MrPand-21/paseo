export type UsageWindowKind = "five_hour" | "weekly" | "weekly_model";

export interface UsageWindow {
  kind: UsageWindowKind;
  /** The model a `weekly_model` window meters. */
  model?: string;
  usedPercent: number;
  resetsAt?: string;
}

export type HoldWindow = UsageWindowKind | "unknown";

/** Keeps one account out of rotation until `until`. */
export interface Hold {
  provider: string;
  until: string;
  window: HoldWindow;
  /** Rotation places and replaces its own holds; a manual one is the user's and stays. */
  source: "rotation" | "manual";
}

export interface Candidate {
  provider: string;
  /** The provider this login derives from; accounts rotate only within one base. */
  base: string;
  enabled: boolean;
  excluded: boolean;
  /** `null` when no usage reading is known for the account. */
  usage: UsageWindow[] | null;
  hold: Hold | null;
}

export type RotationOffReason = "disabled" | "unknown_provider" | "no_other_account";

export type RotationDecision =
  | { kind: "switch"; to: string }
  | { kind: "exhausted"; firstFree?: { provider: string; at: string } }
  | { kind: "off"; reason: RotationOffReason };

export interface RotationQuestion {
  /** The account whose turn just failed at its usage limit. */
  failed: string;
  /** The model the agent runs, which decides whether a model-scoped window applies. */
  model: string | null;
  /** Every login of the host, the failed one included, each with its current hold. */
  candidates: readonly Candidate[];
  now: Date;
  capPercent: number;
}

export const DEFAULT_CAP_PERCENT = 95;
const UNKNOWN_WINDOW_HOLD_MS = 60 * 60 * 1000;
// A full window is checked for its reset in this order, so a 5-hour limit never parks an account
// for a week.
const HOLD_WINDOW_ORDER: readonly UsageWindowKind[] = ["five_hour", "weekly", "weekly_model"];

export function decideRotation(question: RotationQuestion): RotationDecision {
  const failed = question.candidates.find((candidate) => candidate.provider === question.failed);
  if (!failed) return { kind: "off", reason: "unknown_provider" };
  const accounts = question.candidates.filter(
    (candidate) => candidate.base === failed.base && candidate.enabled && !candidate.excluded,
  );
  const others = accounts.filter((candidate) => candidate.provider !== failed.provider);
  if (others.length === 0) return { kind: "off", reason: "no_other_account" };

  const target = others
    .filter((candidate) => hasRoom(candidate, question))
    .sort(
      (left, right) =>
        weeklyReset(left) - weeklyReset(right) || compareIds(left.provider, right.provider),
    )[0];
  if (target) return { kind: "switch", to: target.provider };

  return exhausted([...others, failed], question);
}

export type WakeDecision =
  | { kind: "continue"; on: string }
  | Extract<RotationDecision, { kind: "exhausted" | "off" }>;

/**
 * Where an agent that waited for a reset continues. `failed` is the account it is on and `awaited`
 * the one it waited for, which wins when it has room. Staying on its own account moves nothing, so
 * it comes next and needs no usage reading: no running hold and no window known to be full is
 * enough.
 */
export function decideWake(question: RotationQuestion & { awaited: string }): WakeDecision {
  const own = question.candidates.find((candidate) => candidate.provider === question.failed);
  if (!own) return { kind: "off", reason: "unknown_provider" };
  const others = question.candidates.filter(
    (candidate) =>
      candidate.base === own.base &&
      candidate.enabled &&
      !candidate.excluded &&
      candidate.provider !== own.provider,
  );
  // The awaited account first, then the agent's own, which needs no switch.
  const rank = (candidate: Candidate): number => {
    if (candidate.provider === question.awaited) return 0;
    return candidate === own ? 1 : 2;
  };
  const free = [
    ...others.filter((candidate) => hasRoom(candidate, question)),
    ...(hasRoom({ ...own, usage: own.usage ?? [] }, question) ? [own] : []),
  ].sort(
    (left, right) =>
      rank(left) - rank(right) ||
      weeklyReset(left) - weeklyReset(right) ||
      compareIds(left.provider, right.provider),
  )[0];
  if (free) return { kind: "continue", on: free.provider };
  return exhausted([...others, own], question);
}

// The failed account counts here even when excluded: the agent is on it and can go on there.
function exhausted(
  accounts: readonly Candidate[],
  question: RotationQuestion,
): Extract<RotationDecision, { kind: "exhausted" }> {
  const waiting = accounts
    .map((candidate) => ({ provider: candidate.provider, at: freesAt(candidate, question) }))
    .filter((entry): entry is { provider: string; at: number } => entry.at !== null)
    .sort((left, right) => left.at - right.at || compareIds(left.provider, right.provider))[0];
  return waiting
    ? {
        kind: "exhausted",
        firstFree: { provider: waiting.provider, at: new Date(waiting.at).toISOString() },
      }
    : { kind: "exhausted" };
}

/**
 * The account a new agent starts on: the choice rotation makes, with no account ruled out as the
 * failed one. `preferred` is kept when no account of its base has room.
 */
export function pickStartAccount(
  question: Omit<RotationQuestion, "failed"> & { preferred: string },
): string {
  const preferred = question.candidates.find(
    (candidate) => candidate.provider === question.preferred,
  );
  if (!preferred) return question.preferred;
  const asked = { ...question, failed: question.preferred };
  const target = question.candidates
    .filter(
      (candidate) =>
        candidate.base === preferred.base &&
        candidate.enabled &&
        !candidate.excluded &&
        hasRoom(candidate, asked),
    )
    .sort(
      (left, right) =>
        weeklyReset(left) - weeklyReset(right) || compareIds(left.provider, right.provider),
    )[0];
  return target?.provider ?? question.preferred;
}

/** The hold a failed account gets: until the reset of the window that is full. */
export function holdForLimit(input: {
  provider: string;
  usage: UsageWindow[] | null;
  model: string | null;
  now: Date;
  capPercent: number;
}): Hold {
  const full = (input.usage ?? [])
    .filter((window) => applies(window, input.model) && isSpent(window, input))
    .sort(
      (left, right) => HOLD_WINDOW_ORDER.indexOf(left.kind) - HOLD_WINDOW_ORDER.indexOf(right.kind),
    )
    .find((window) => window.resetsAt !== undefined);
  if (full?.resetsAt) {
    return {
      provider: input.provider,
      until: full.resetsAt,
      window: full.kind,
      source: "rotation",
    };
  }
  return {
    provider: input.provider,
    until: new Date(input.now.getTime() + UNKNOWN_WINDOW_HOLD_MS).toISOString(),
    window: "unknown",
    source: "rotation",
  };
}

export function isHoldActive(hold: Hold, now: Date): boolean {
  return Date.parse(hold.until) > now.getTime();
}

function hasRoom(candidate: Candidate, question: RotationQuestion): boolean {
  if (candidate.hold && isHoldActive(candidate.hold, question.now)) return false;
  if (!candidate.usage) return false;
  return candidate.usage
    .filter((window) => applies(window, question.model))
    .every((window) => !isSpent(window, question));
}

/** When the account can take an agent again, or `null` when nothing known says. */
function freesAt(candidate: Candidate, question: RotationQuestion): number | null {
  const held =
    candidate.hold && isHoldActive(candidate.hold, question.now)
      ? Date.parse(candidate.hold.until)
      : null;
  const spent = (candidate.usage ?? []).filter(
    (window) => applies(window, question.model) && isSpent(window, question),
  );
  if (spent.some((window) => window.resetsAt === undefined)) return held;
  const resets = spent.map((window) => Date.parse(window.resetsAt!));
  if (held === null && resets.length === 0) return null;
  return Math.max(held ?? 0, ...resets);
}

function applies(window: UsageWindow, model: string | null): boolean {
  if (window.kind !== "weekly_model") return true;
  if (!window.model || !model) return false;
  const scoped = normalizeModel(window.model);
  return scoped.length > 0 && normalizeModel(model).includes(scoped);
}

function isSpent(window: UsageWindow, at: { now: Date; capPercent: number }): boolean {
  if (window.resetsAt !== undefined && Date.parse(window.resetsAt) <= at.now.getTime()) {
    return false;
  }
  return window.usedPercent >= at.capPercent;
}

function weeklyReset(candidate: Candidate): number {
  const weekly = candidate.usage?.find((window) => window.kind === "weekly");
  const at = weekly?.resetsAt === undefined ? Number.NaN : Date.parse(weekly.resetsAt);
  return Number.isNaN(at) ? Number.MAX_SAFE_INTEGER : at;
}

function normalizeModel(model: string): string {
  return model.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function compareIds(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
