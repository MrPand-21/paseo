import type { PlaionRotationAccount } from "@getpaseo/protocol/plaion/rotation";
import { formatMessageTimestamp, formatTimeOfDay, localCalendarDaysBetween } from "@/utils/time";

export interface RotationPayload {
  enabled: boolean;
  accounts: PlaionRotationAccount[];
}

export interface RotationChange {
  enabled?: boolean;
  account?: { provider: string; excluded: boolean };
}

/** The part of the daemon client the rotation settings use. */
export interface RotationClient {
  getLastServerInfoMessage(): {
    features?: { plaionProviderRotation?: boolean } | null;
  } | null;
  getPlaionRotation(): Promise<RotationPayload>;
  setPlaionRotation(input: RotationChange): Promise<RotationPayload & { error: string | null }>;
}

/** Where the model finds the host's client. The client changes as the host reconnects. */
export interface RotationHost {
  getClient(): RotationClient | null;
  subscribe(listener: () => void): () => void;
}

export type RotationState =
  | { kind: "hidden" }
  | { kind: "ready"; enabled: boolean; accounts: PlaionRotationAccount[] };

/** One fact under a login's name. The page words each in the app's language. */
export type RotationRowFact =
  | { kind: "usage"; window: "five_hour" | "weekly" | "weekly_model"; percent: number }
  | { kind: "usage_unknown" }
  | { kind: "held"; until: Date }
  | { kind: "waiting"; agents: number; until: Date };

export interface RotationRowView {
  provider: string;
  label: string;
  /** Whether rotation may move an agent to this login. */
  included: boolean;
  facts: RotationRowFact[];
}

/** When a limit resets: the clock time today, with the weekday for the six days after. */
export function formatResetTime(date: Date, now: Date = new Date()): string {
  const daysAhead = localCalendarDaysBetween(now, date);
  if (daysAhead < 1 || daysAhead > 6) return formatMessageTimestamp(date, now);
  const weekday = date.toLocaleDateString(undefined, { weekday: "short" });
  return `${weekday} ${formatTimeOfDay(date)}`;
}

const WINDOW_ORDER = ["five_hour", "weekly", "weekly_model"] as const;

function isKnownWindow(kind: string): kind is (typeof WINDOW_ORDER)[number] {
  return (WINDOW_ORDER as readonly string[]).includes(kind);
}

function futureDate(iso: string | undefined, now: Date): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return date.getTime() > now.getTime() ? date : null;
}

/** How one login reads as a settings row: its usage, then a hold or the agents waiting for it. */
export function rotationRowView(account: PlaionRotationAccount, now: Date): RotationRowView {
  // A login meters one model-scoped window per model; the fullest one says the most.
  const fullest = new Map<(typeof WINDOW_ORDER)[number], number>();
  for (const window of account.usage ?? []) {
    if (!isKnownWindow(window.kind)) continue;
    const percent = Math.round(window.usedPercent);
    fullest.set(window.kind, Math.max(fullest.get(window.kind) ?? 0, percent));
  }
  const usage: RotationRowFact[] = WINDOW_ORDER.flatMap((window) => {
    const percent = fullest.get(window);
    return percent === undefined ? [] : [{ kind: "usage", window, percent }];
  });
  const heldUntil = futureDate(account.holdUntil, now);
  const waitingUntil = futureDate(account.waiting?.until, now);
  return {
    provider: account.provider,
    label: account.label,
    included: !account.excluded,
    facts: [
      ...(usage.length > 0 ? usage : [{ kind: "usage_unknown" } as const]),
      ...(heldUntil ? [{ kind: "held", until: heldUntil } as const] : []),
      ...(account.waiting && waitingUntil
        ? [{ kind: "waiting", agents: account.waiting.agents, until: waitingUntil } as const]
        : []),
    ],
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const HIDDEN: RotationState = { kind: "hidden" };

// The block has nothing to show for a host with one login per provider.
function toState(payload: RotationPayload): RotationState {
  if (payload.accounts.length === 0) return HIDDEN;
  return { kind: "ready", enabled: payload.enabled, accounts: payload.accounts };
}

/**
 * One host's account rotation settings. The model asks the host each time the host connects, and
 * only while something is subscribed. It stays hidden for a host that is offline, lacks the
 * feature, has no provider with two logins, or fails to answer.
 */
export function createRotationModel(host: RotationHost) {
  let state: RotationState = HIDDEN;
  let client: RotationClient | null = null;
  let stopHost: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const publish = (next: RotationState) => {
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  };

  const settle = (from: RotationClient, next: RotationState) => {
    if (client === from) publish(next);
  };

  const load = (from: RotationClient) => {
    from.getPlaionRotation().then(
      (payload) => settle(from, toState(payload)),
      () => settle(from, HIDDEN),
    );
  };

  const sync = () => {
    const candidate = host.getClient();
    // The runtime keeps a client across reconnects but clears server info until the handshake.
    const info = candidate?.getLastServerInfoMessage();
    const next = candidate && info?.features?.plaionProviderRotation === true ? candidate : null;
    if (next === client) return;
    client = next;
    publish(HIDDEN);
    if (next) load(next);
  };

  return {
    getSnapshot: (): RotationState => state,
    /** Asks the host again, for when its logins changed. What is shown stays until it answers. */
    refresh(): void {
      if (client) load(client);
    },
    /** Resolves to what went wrong, or null. The block shows what the host answers either way. */
    async change(input: RotationChange): Promise<string | null> {
      const from = client;
      if (!from) return "This host is offline";
      try {
        const payload = await from.setPlaionRotation(input);
        settle(from, toState(payload));
        return payload.error;
      } catch (error) {
        return errorMessage(error);
      }
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (!stopHost) {
        stopHost = host.subscribe(sync);
        sync();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stopHost?.();
        stopHost = null;
        client = null;
        state = HIDDEN;
      };
    },
  };
}

export type RotationModel = ReturnType<typeof createRotationModel>;
