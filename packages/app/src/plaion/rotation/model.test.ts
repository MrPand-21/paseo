import { describe, expect, it } from "vitest";
import type { PlaionRotationAccount } from "@getpaseo/protocol/plaion/rotation";
import { formatMessageTimestamp, formatTimeOfDay } from "@/utils/time";
import {
  createRotationModel,
  formatResetTime,
  rotationRowView,
  type RotationChange,
  type RotationClient,
  type RotationPayload,
} from "./model";

const NOW = new Date("2026-12-19T18:00:00.000Z");
const LATER = "2026-12-19T21:20:00.000Z";

const login = (overrides: Partial<PlaionRotationAccount> = {}): PlaionRotationAccount => ({
  provider: "claude-b",
  base: "claude",
  label: "Profile 2",
  excluded: false,
  usage: [
    { kind: "weekly", usedPercent: 71.4 },
    { kind: "five_hour", usedPercent: 12 },
  ],
  ...overrides,
});

describe("formatResetTime", () => {
  const now = new Date(2026, 11, 19, 18, 0);

  it("gives the clock time for a reset later today", () => {
    const reset = new Date(2026, 11, 19, 21, 20);
    expect(formatResetTime(reset, now)).toBe(formatTimeOfDay(reset));
  });

  it("adds the weekday for a reset in the next six days", () => {
    const reset = new Date(2026, 11, 22, 9, 5);
    const weekday = reset.toLocaleDateString(undefined, { weekday: "short" });
    expect(formatResetTime(reset, now)).toBe(`${weekday} ${formatTimeOfDay(reset)}`);
  });

  it("gives the full date for a reset a week or more away", () => {
    const reset = new Date(2026, 11, 26, 9, 5);
    expect(formatResetTime(reset, now)).toBe(formatMessageTimestamp(reset, now));
  });
});

describe("rotationRowView", () => {
  it("reads a login's usage, 5-hour window first, as whole percents", () => {
    expect(rotationRowView(login(), NOW)).toEqual({
      provider: "claude-b",
      label: "Profile 2",
      included: true,
      facts: [
        { kind: "usage", window: "five_hour", percent: 12 },
        { kind: "usage", window: "weekly", percent: 71 },
      ],
    });
  });

  it("says the usage is unknown for a login with no reading", () => {
    expect(rotationRowView(login({ usage: null }), NOW).facts).toEqual([{ kind: "usage_unknown" }]);
    expect(rotationRowView(login({ usage: [] }), NOW).facts).toEqual([{ kind: "usage_unknown" }]);
  });

  it("shows the fullest model-scoped window and skips a window it does not know", () => {
    const view = rotationRowView(
      login({
        usage: [
          { kind: "weekly_model", usedPercent: 40 },
          { kind: "weekly_model", usedPercent: 88 },
          { kind: "monthly", usedPercent: 99 },
        ],
      }),
      NOW,
    );

    expect(view.facts).toEqual([{ kind: "usage", window: "weekly_model", percent: 88 }]);
  });

  it("shows a hold with its end time after the usage", () => {
    expect(rotationRowView(login({ holdUntil: LATER }), NOW).facts.at(-1)).toEqual({
      kind: "held",
      until: new Date(LATER),
    });
  });

  it("shows how many agents wait for the login and when the first continues", () => {
    const view = rotationRowView(login({ waiting: { agents: 2, until: LATER } }), NOW);

    expect(view.facts.at(-1)).toEqual({ kind: "waiting", agents: 2, until: new Date(LATER) });
  });

  it("drops a hold or a wait whose time has passed or cannot be read", () => {
    const past = "2026-12-19T17:00:00.000Z";
    const view = rotationRowView(
      login({ usage: null, holdUntil: past, waiting: { agents: 1, until: "soon" } }),
      NOW,
    );

    expect(view.facts).toEqual([{ kind: "usage_unknown" }]);
  });

  it("marks an excluded login as not included", () => {
    expect(rotationRowView(login({ excluded: true }), NOW).included).toBe(false);
  });
});

class FakeClient implements RotationClient {
  requests = 0;
  changes: RotationChange[] = [];
  state: RotationPayload = { enabled: true, accounts: [login({ provider: "claude" }), login()] };
  failGet = false;
  setError: string | null = null;
  constructor(private readonly features: { plaionProviderRotation?: boolean } | null) {}
  getLastServerInfoMessage() {
    return this.features ? { features: this.features } : null;
  }
  async getPlaionRotation() {
    this.requests += 1;
    if (this.failGet) throw new Error("timed out");
    return this.state;
  }
  async setPlaionRotation(input: RotationChange) {
    this.changes.push(input);
    if (this.setError === null) {
      const { enabled, account: changed } = input;
      this.state = {
        enabled: enabled ?? this.state.enabled,
        accounts: this.state.accounts.map((account) =>
          account.provider === changed?.provider
            ? { ...account, excluded: changed.excluded }
            : account,
        ),
      };
    }
    return { ...this.state, error: this.setError };
  }
}

function setup(initial: FakeClient | null) {
  let client = initial;
  const hostListeners = new Set<() => void>();
  const model = createRotationModel({
    getClient: () => client,
    subscribe: (listener) => {
      hostListeners.add(listener);
      return () => hostListeners.delete(listener);
    },
  });
  const unsubscribe = model.subscribe(() => undefined);
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    model,
    unsubscribe,
    flush,
    connect(next: FakeClient | null) {
      client = next;
      for (const listener of hostListeners) listener();
    },
  };
}

describe("rotation settings model", () => {
  it("shows the switch and the logins once the host answers", async () => {
    const client = new FakeClient({ plaionProviderRotation: true });
    const { model, flush } = setup(client);
    expect(model.getSnapshot()).toEqual({ kind: "hidden" });

    await flush();

    expect(model.getSnapshot()).toEqual({ kind: "ready", ...client.state });
  });

  it("stays hidden for a host without the feature, and does not ask it", async () => {
    const client = new FakeClient({});
    const { model, flush } = setup(client);
    await flush();

    expect(model.getSnapshot()).toEqual({ kind: "hidden" });
    expect(client.requests).toBe(0);
  });

  it("stays hidden when no provider has more than one login", async () => {
    const client = new FakeClient({ plaionProviderRotation: true });
    client.state = { enabled: true, accounts: [] };
    const { model, flush } = setup(client);
    await flush();

    expect(model.getSnapshot()).toEqual({ kind: "hidden" });
  });

  it("stays hidden while the host is offline or its answer fails, and asks again on reconnect", async () => {
    const client = new FakeClient({ plaionProviderRotation: true });
    client.failGet = true;
    const { model, flush, connect } = setup(null);
    expect(model.getSnapshot()).toEqual({ kind: "hidden" });

    connect(client);
    await flush();
    expect(model.getSnapshot()).toEqual({ kind: "hidden" });

    client.failGet = false;
    connect(null);
    connect(client);
    await flush();
    expect(model.getSnapshot()).toMatchObject({ kind: "ready", enabled: true });
    expect(client.requests).toBe(2);
  });

  it("asks again when told the host's logins changed", async () => {
    const client = new FakeClient({ plaionProviderRotation: true });
    client.state = { enabled: true, accounts: [] };
    const { model, flush } = setup(client);
    await flush();

    client.state = { enabled: true, accounts: [login({ provider: "claude" }), login()] };
    model.refresh();
    await flush();

    expect(model.getSnapshot()).toMatchObject({ kind: "ready" });
    expect(client.requests).toBe(2);
  });

  it("saves an exclusion and shows what the host answers", async () => {
    const client = new FakeClient({ plaionProviderRotation: true });
    const { model, flush } = setup(client);
    await flush();

    const error = await model.change({ account: { provider: "claude-b", excluded: true } });

    expect(error).toBeNull();
    expect(client.changes).toEqual([{ account: { provider: "claude-b", excluded: true } }]);
    const state = model.getSnapshot();
    expect(state.kind === "ready" && state.accounts.map((account) => account.excluded)).toEqual([
      false,
      true,
    ]);
  });

  it("reports why a change was not saved and keeps the host's state", async () => {
    const client = new FakeClient({ plaionProviderRotation: true });
    client.setError = "config.json is read-only";
    const { model, flush } = setup(client);
    await flush();

    expect(await model.change({ enabled: false })).toBe("config.json is read-only");
    expect(model.getSnapshot()).toMatchObject({ kind: "ready", enabled: true });
  });

  it("reports an offline host for a change made with no connection", async () => {
    const { model } = setup(null);

    expect(await model.change({ enabled: false })).toBe("This host is offline");
  });
});
