import type {
  PlaionRotationAccount,
  PlaionRotationGetRequest,
  PlaionRotationSetRequest,
} from "@getpaseo/protocol/plaion/rotation";
import type { SessionOutboundMessage } from "../../messages.js";
import type { HoldStore } from "./holds.js";
import type { UsageWindow } from "./policy.js";
import type { RotationAccount } from "./rotator.js";
import type { WaitStore } from "./waits.js";

/** `agents.rotation` as saved. */
export interface SavedRotation {
  enabled?: boolean;
  exclude?: string[];
}

/** What the settings requests read and change on the daemon. */
export interface RotationSettingsHost {
  now: () => Date;
  saved: () => Promise<SavedRotation | undefined>;
  update: (change: (current: SavedRotation) => SavedRotation) => Promise<void>;
  accounts: () => RotationAccount[];
  /** The readings the daemon already has, without waiting for a fetch. */
  usage: (
    targets: readonly { provider: string; model: string | null }[],
  ) => Promise<(UsageWindow[] | null)[]>;
  holds: Pick<HoldStore, "active">;
  waits: Pick<WaitStore, "all">;
}

type GetResponse = Extract<SessionOutboundMessage, { type: "plaion.rotation.get.response" }>;
type SetResponse = Extract<SessionOutboundMessage, { type: "plaion.rotation.set.response" }>;
type RotationState = Pick<GetResponse["payload"], "enabled" | "accounts">;

// The daemon sets this once rotation is wired; until then there is nothing to rotate.
let daemonHost: RotationSettingsHost | null = null;

export function setRotationSettingsHost(host: RotationSettingsHost | null): void {
  daemonHost = host;
}

/** The switch, and every enabled login of a provider that has more than one. */
export async function readRotationState(host: RotationSettingsHost | null): Promise<RotationState> {
  if (!host) return { enabled: false, accounts: [] };
  const saved = await host.saved();
  const enabled = host.accounts().filter((account) => account.enabled);
  const logins = enabled.filter(
    (account) => enabled.filter((other) => other.base === account.base).length > 1,
  );
  // One read per provider, as rotation itself reads usage.
  const bases = [...new Set(logins.map((account) => account.base))];
  const [readings, holds, waits] = await Promise.all([
    Promise.all(
      bases.map(async (base) => {
        const group = logins.filter((account) => account.base === base);
        const usage = await host.usage(
          group.map((account) => ({ provider: account.provider, model: null })),
        );
        return group.map((account, index) => [account.provider, usage[index] ?? null] as const);
      }),
    ),
    host.holds.active(host.now()),
    host.waits.all(),
  ]);
  const usageOf = new Map(readings.flat());
  const accounts = logins.map((account): PlaionRotationAccount => {
    const hold = holds.find((entry) => entry.provider === account.provider);
    const waiting = waits
      .filter((wait) => wait.provider === account.provider)
      .map((wait) => wait.until)
      .sort();
    const row: PlaionRotationAccount = {
      provider: account.provider,
      base: account.base,
      label: account.label,
      excluded: saved?.exclude?.includes(account.provider) === true,
      usage: usageOf.get(account.provider) ?? null,
    };
    if (hold) row.holdUntil = hold.until;
    if (waiting[0]) row.waiting = { agents: waiting.length, until: waiting[0] };
    return row;
  });
  return { enabled: saved?.enabled !== false, accounts };
}

export async function answerRotationGetRequest(
  request: PlaionRotationGetRequest,
  host: RotationSettingsHost | null = daemonHost,
): Promise<GetResponse> {
  return {
    type: "plaion.rotation.get.response",
    payload: { requestId: request.requestId, ...(await readRotationState(host)) },
  };
}

export async function answerRotationSetRequest(
  request: PlaionRotationSetRequest,
  host: RotationSettingsHost | null = daemonHost,
): Promise<SetResponse> {
  let error: string | null = null;
  try {
    if (!host) throw new Error("Account rotation is not running on this host");
    const { enabled, account } = request;
    await host.update((current) => {
      const exclude = new Set(current.exclude);
      if (account?.excluded) exclude.add(account.provider);
      else if (account) exclude.delete(account.provider);
      return {
        ...current,
        ...(enabled === undefined ? {} : { enabled }),
        ...(account ? { exclude: [...exclude].sort() } : {}),
      };
    });
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  return {
    type: "plaion.rotation.set.response",
    payload: { requestId: request.requestId, ...(await readRotationState(host)), error },
  };
}
