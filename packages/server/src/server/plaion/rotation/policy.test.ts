import { describe, expect, it } from "vitest";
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

const NOW = new Date("2026-12-19T18:00:00.000Z");
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

const fiveHour = (usedPercent: number, resetsInHours = 3): UsageWindow => ({
  kind: "five_hour",
  usedPercent,
  resetsAt: at(resetsInHours),
});
const weekly = (usedPercent: number, resetsInHours = 72): UsageWindow => ({
  kind: "weekly",
  usedPercent,
  resetsAt: at(resetsInHours),
});
const fable = (usedPercent: number, resetsInHours = 100): UsageWindow => ({
  kind: "weekly_model",
  model: "Fable",
  usedPercent,
  resetsAt: at(resetsInHours),
});

function account(provider: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    provider,
    base: "claude",
    enabled: true,
    excluded: false,
    usage: [fiveHour(10), weekly(10)],
    hold: null,
    ...overrides,
  };
}

const hold = (provider: string, hours: number, source: Hold["source"] = "rotation"): Hold => ({
  provider,
  until: at(hours),
  window: "five_hour",
  source,
});

const FAILED = account("claude", { usage: [fiveHour(100), weekly(40)], hold: hold("claude", 3) });

function decide(
  others: Candidate[],
  options: { model?: string | null; capPercent?: number; failed?: Candidate } = {},
): RotationDecision {
  return decideRotation({
    failed: "claude",
    model: options.model ?? "claude-opus-5-5",
    candidates: [options.failed ?? FAILED, ...others],
    now: NOW,
    capPercent: options.capPercent ?? 95,
  });
}

describe("decideRotation", () => {
  const cases: Array<{ name: string; others: Candidate[]; expected: RotationDecision }> = [
    {
      name: "switches to another login with room",
      others: [account("claude-b")],
      expected: { kind: "switch", to: "claude-b" },
    },
    {
      name: "skips a disabled login",
      others: [account("claude-b", { enabled: false }), account("claude-c")],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "skips an excluded login",
      others: [account("claude-b", { excluded: true }), account("claude-c")],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "skips a held login",
      others: [account("claude-b", { hold: hold("claude-b", 2) }), account("claude-c")],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "skips a login held by hand",
      others: [account("claude-b", { hold: hold("claude-b", 2, "manual") }), account("claude-c")],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "takes a login whose hold has run out",
      others: [account("claude-b", { hold: hold("claude-b", -1) })],
      expected: { kind: "switch", to: "claude-b" },
    },
    {
      name: "skips a login of another base provider",
      others: [account("codex", { base: "codex" }), account("claude-c")],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "never targets a login with no usage reading",
      others: [account("claude-b", { usage: null }), account("claude-c")],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "skips a login at the cap on its 5-hour window",
      others: [account("claude-b", { usage: [fiveHour(95), weekly(10)] }), account("claude-c")],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "skips a login at the cap on its weekly window",
      others: [account("claude-b", { usage: [fiveHour(10), weekly(99)] }), account("claude-c")],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "takes a login just under the cap",
      others: [account("claude-b", { usage: [fiveHour(94.9), weekly(94.9)] })],
      expected: { kind: "switch", to: "claude-b" },
    },
    {
      name: "counts a full window whose reset has passed as empty",
      others: [account("claude-b", { usage: [fiveHour(100, -1), weekly(10)] })],
      expected: { kind: "switch", to: "claude-b" },
    },
    {
      name: "counts a window missing from a reading as empty",
      others: [account("claude-b", { usage: [weekly(10)] })],
      expected: { kind: "switch", to: "claude-b" },
    },
    {
      name: "picks the soonest weekly reset among eligible logins",
      others: [
        account("claude-b", { usage: [fiveHour(10), weekly(10, 120)] }),
        account("claude-c", { usage: [fiveHour(50), weekly(80, 20)] }),
        account("claude-d", { usage: [fiveHour(10), weekly(10, 60)] }),
      ],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "breaks a tie on the weekly reset by provider id",
      others: [account("claude-d"), account("claude-b"), account("claude-c")],
      expected: { kind: "switch", to: "claude-b" },
    },
    {
      name: "ranks a login with no weekly reset time last",
      others: [
        account("claude-b", { usage: [fiveHour(10)] }),
        account("claude-c", { usage: [fiveHour(10), weekly(10, 150)] }),
      ],
      expected: { kind: "switch", to: "claude-c" },
    },
    {
      name: "is off when the provider has no other login",
      others: [account("codex", { base: "codex" })],
      expected: { kind: "off", reason: "no_other_account" },
    },
    {
      name: "is off when every other login is disabled or excluded",
      others: [account("claude-b", { enabled: false }), account("claude-c", { excluded: true })],
      expected: { kind: "off", reason: "no_other_account" },
    },
    {
      name: "is exhausted and names the login that frees first",
      others: [
        account("claude-b", { usage: [fiveHour(100, 4), weekly(10)] }),
        account("claude-c", { usage: [fiveHour(10), weekly(100, 50)] }),
      ],
      expected: { kind: "exhausted", firstFree: { provider: "claude", at: at(3) } },
    },
    {
      name: "frees a held login only once its full window has also reset",
      others: [
        account("claude-b", {
          hold: hold("claude-b", 1),
          usage: [fiveHour(100, 2), weekly(10)],
        }),
      ],
      expected: { kind: "exhausted", firstFree: { provider: "claude-b", at: at(2) } },
    },
    {
      name: "names the failed login as first free when the only other one has no reading",
      others: [account("claude-b", { usage: null })],
      expected: { kind: "exhausted", firstFree: { provider: "claude", at: at(3) } },
    },
  ];

  it.each(cases)("$name", ({ others, expected }) => {
    expect(decide(others)).toEqual(expected);
  });

  it("is exhausted with no time when nothing known says when an account frees", () => {
    const failed = account("claude", { usage: null, hold: null });
    expect(decide([account("claude-b", { usage: null })], { failed })).toEqual({
      kind: "exhausted",
    });
  });

  it("is off for a provider it does not know", () => {
    expect(
      decideRotation({
        failed: "ghost",
        model: null,
        candidates: [account("claude-b")],
        now: NOW,
        capPercent: 95,
      }),
    ).toEqual({ kind: "off", reason: "unknown_provider" });
  });

  it("applies a model-scoped weekly window only to an agent on that model", () => {
    const fableSpent = account("claude-b", { usage: [fiveHour(10), weekly(10), fable(100)] });
    const other = account("claude-c", { usage: [fiveHour(10), weekly(10, 200), fable(20)] });

    expect(decide([fableSpent, other], { model: "claude-opus-5-5" })).toEqual({
      kind: "switch",
      to: "claude-b",
    });
    expect(decide([fableSpent, other], { model: "claude-fable-5-2" })).toEqual({
      kind: "switch",
      to: "claude-c",
    });
    expect(decide([fableSpent, other], { model: null })).toEqual({
      kind: "switch",
      to: "claude-b",
    });
  });

  it("follows the cap it is given", () => {
    const busy = account("claude-b", { usage: [fiveHour(70), weekly(10)] });
    expect(decide([busy], { capPercent: 95 })).toEqual({ kind: "switch", to: "claude-b" });
    expect(decide([busy], { capPercent: 60 }).kind).toBe("exhausted");
  });

  it("lands two agents that fail together on the same new account", () => {
    const others = [
      account("claude-b", { usage: [fiveHour(10), weekly(10, 30)] }),
      account("claude-c", { usage: [fiveHour(10), weekly(10, 90)] }),
    ];
    const reading = [fiveHour(100), weekly(40)];
    const first = decide(others, {
      failed: account("claude", {
        usage: reading,
        hold: holdForLimit({
          provider: "claude",
          usage: reading,
          model: null,
          now: NOW,
          capPercent: 95,
        }),
      }),
    });
    // The second agent decides after the first one's hold is saved and its move is under way.
    const second = decide(others, { failed: FAILED });

    expect(first).toEqual({ kind: "switch", to: "claude-b" });
    expect(second).toEqual(first);
  });
});

describe("pickStartAccount", () => {
  const pick = (preferred: string, candidates: Candidate[], model: string | null = null) =>
    pickStartAccount({ preferred, model, candidates, now: NOW, capPercent: 95 });

  it("starts a new agent on the account with room whose weekly window resets soonest", () => {
    const candidates = [
      account("claude", { usage: [fiveHour(10), weekly(10, 100)] }),
      account("claude-profile-2", { usage: [fiveHour(10), weekly(10, 20)] }),
      account("claude-profile-3", { usage: [fiveHour(99), weekly(10, 5)] }),
    ];
    expect(pick("claude", candidates)).toBe("claude-profile-2");
  });

  it("skips held, excluded and unread accounts, and other providers", () => {
    const candidates = [
      account("claude", { usage: [fiveHour(100), weekly(10)] }),
      account("claude-profile-2", { hold: hold("claude-profile-2", 2) }),
      account("claude-profile-3", { excluded: true }),
      account("claude-profile-4", { usage: null }),
      account("codex", { base: "codex", usage: [fiveHour(1), weekly(1, 1)] }),
      account("claude-profile-5", { usage: [fiveHour(10), weekly(10, 90)] }),
    ];
    expect(pick("claude", candidates)).toBe("claude-profile-5");
  });

  it("keeps the preferred account when none has room or it is unknown", () => {
    const full = [account("claude", { usage: [fiveHour(100), weekly(10)] })];
    expect(pick("claude", full)).toBe("claude");
    expect(pick("gemini", full)).toBe("gemini");
  });
});

describe("holdForLimit", () => {
  const holdFor = (usage: UsageWindow[] | null, model: string | null = "claude-opus-5-5") =>
    holdForLimit({ provider: "claude", usage, model, now: NOW, capPercent: 95 });

  it("holds until the 5-hour reset when the 5-hour window is full", () => {
    expect(holdFor([fiveHour(100, 3), weekly(50, 72)])).toEqual({
      provider: "claude",
      until: at(3),
      window: "five_hour",
      source: "rotation",
    });
  });

  it("holds until the 5-hour reset before the weekly one when both are full", () => {
    expect(holdFor([weekly(100, 72), fiveHour(100, 3)])).toMatchObject({
      until: at(3),
      window: "five_hour",
    });
  });

  it("holds until the weekly reset when only the weekly window is full", () => {
    expect(holdFor([fiveHour(20, 3), weekly(100, 72)])).toMatchObject({
      until: at(72),
      window: "weekly",
    });
  });

  it("holds until the model's weekly reset only for an agent on that model", () => {
    const usage = [fiveHour(20), weekly(20), fable(100, 100)];
    expect(holdFor(usage, "claude-fable-5-2")).toMatchObject({
      until: at(100),
      window: "weekly_model",
    });
    expect(holdFor(usage, "claude-opus-5-5")).toMatchObject({ until: at(1), window: "unknown" });
  });

  it("holds for one hour when no reading says which window is full", () => {
    const hour = { provider: "claude", until: at(1), window: "unknown", source: "rotation" };
    expect(holdFor(null)).toEqual(hour);
    expect(holdFor([fiveHour(40), weekly(40)])).toEqual(hour);
    expect(holdFor([{ kind: "five_hour", usedPercent: 100 }])).toEqual(hour);
  });
});

describe("decideWake", () => {
  const LATER = new Date(NOW.getTime() + 4 * 3_600_000);
  const wake = (candidates: Candidate[], options: { awaited?: string; now?: Date } = {}) =>
    decideWake({
      failed: "claude",
      awaited: options.awaited ?? "claude-b",
      model: "claude-opus-5-5",
      candidates,
      now: options.now ?? LATER,
      capPercent: 95,
    });

  it("continues on the awaited account once its window has reset", () => {
    expect(wake([FAILED, account("claude-b", { usage: [fiveHour(100, 3)] })])).toEqual({
      kind: "continue",
      on: "claude-b",
    });
  });

  it("prefers the awaited account over another one with room", () => {
    expect(
      wake([FAILED, account("claude-b"), account("claude-c")], { awaited: "claude-c" }),
    ).toEqual({ kind: "continue", on: "claude-c" });
  });

  it("stays on its own account when the awaited one is still full and its own has room", () => {
    expect(
      wake([FAILED, account("claude-b", { usage: [fiveHour(100, 9)] }), account("claude-c")]),
    ).toEqual({ kind: "continue", on: "claude" });
  });

  it("takes another account with room when the awaited one and its own are still full", () => {
    expect(
      wake([
        account("claude", { usage: [fiveHour(100, 9)] }),
        account("claude-b", { usage: [fiveHour(100, 9)] }),
        account("claude-c"),
      ]),
    ).toEqual({ kind: "continue", on: "claude-c" });
  });

  it("stays on its own account without a usage reading once its hold has ended", () => {
    const own = account("claude", { usage: null, hold: hold("claude", 3) });
    expect(wake([own, account("claude-b", { usage: null })], { awaited: "claude" })).toEqual({
      kind: "continue",
      on: "claude",
    });
  });

  it("does not move to another account without a usage reading", () => {
    const own = account("claude", { usage: [fiveHour(100, 9)] });
    expect(wake([own, account("claude-b", { usage: null })])).toEqual({
      kind: "exhausted",
      firstFree: { provider: "claude", at: at(9) },
    });
  });

  it("names the new first free account when readings changed and none has room", () => {
    expect(
      wake([
        account("claude", { usage: [fiveHour(100, 9)] }),
        account("claude-b", { usage: [fiveHour(100, 6)] }),
      ]),
    ).toEqual({ kind: "exhausted", firstFree: { provider: "claude-b", at: at(6) } });
  });

  it("is off for an agent whose account is no longer known", () => {
    expect(wake([account("claude-b")])).toEqual({ kind: "off", reason: "unknown_provider" });
  });
});
