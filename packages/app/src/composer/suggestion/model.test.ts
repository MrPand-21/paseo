import { describe, expect, it } from "vitest";
import type { StreamItem } from "@/types/stream";
import {
  resolveFinishedTurnKey,
  resolveSuggestionKeyAction,
  settleSuggestionResponse,
  turnToRequestSuggestionFor,
  visibleSuggestion,
  type SuggestionSlot,
} from "./model";

const timestamp = new Date("2026-01-01T00:00:00.000Z");

function user(id: string): StreamItem {
  return { kind: "user_message", id, text: "do it", timestamp };
}

function assistant(id: string): StreamItem {
  return { kind: "assistant_message", id, text: "Done.", timestamp };
}

function thought(id: string): StreamItem {
  return { kind: "thought", id, text: "hmm", timestamp, status: "ready" };
}

const ready: SuggestionSlot = {
  phase: "ready",
  suggestion: { agentId: "agent-1", turnKey: "a1", text: "Run the tests" },
};

describe("resolveFinishedTurnKey", () => {
  it("names the turn by the assistant message that ended it", () => {
    expect(
      resolveFinishedTurnKey({
        isTurnActive: false,
        tail: [user("u1"), assistant("a1")],
        head: [],
      }),
    ).toBe("a1");
  });

  it("reads the live head after the tail and skips rows that are not messages", () => {
    expect(
      resolveFinishedTurnKey({
        isTurnActive: false,
        tail: [user("u1"), assistant("a1")],
        head: [assistant("a2"), thought("t1")],
      }),
    ).toBe("a2");
  });

  it("has no finished turn while one runs", () => {
    expect(
      resolveFinishedTurnKey({ isTurnActive: true, tail: [user("u1"), assistant("a1")], head: [] }),
    ).toBeNull();
  });

  it("has no finished turn once the user has sent the next message", () => {
    expect(
      resolveFinishedTurnKey({
        isTurnActive: false,
        tail: [user("u1"), assistant("a1"), user("u2")],
        head: [],
      }),
    ).toBeNull();
  });

  it("has no finished turn in an empty chat", () => {
    expect(resolveFinishedTurnKey({ isTurnActive: false, tail: [], head: [] })).toBeNull();
  });
});

describe("turnToRequestSuggestionFor", () => {
  const asking = {
    hostSupportsSuggestions: true,
    settingEnabled: true,
    turnJustEnded: true,
    turnKey: "a1",
    composerVisible: true,
    composerText: "",
    slot: undefined,
  };

  it("asks when a turn ends in front of an empty composer", () => {
    expect(turnToRequestSuggestionFor(asking)).toBe("a1");
  });

  it.each([
    ["the host lacks the feature", { hostSupportsSuggestions: false }],
    ["the setting is off", { settingEnabled: false }],
    ["no turn just ended", { turnJustEnded: false }],
    ["the turn ended without an assistant message", { turnKey: null }],
    ["the composer is not on screen", { composerVisible: false }],
    ["the composer holds a draft", { composerText: "wait" }],
    ["the turn is already being asked about", { slot: { phase: "pending", turnKey: "a1" } }],
    ["the turn already has a suggestion", { slot: ready }],
    ["the turn's suggestion was dismissed", { slot: { phase: "closed", turnKey: "a1" } }],
  ] as const)("does not ask when %s", (_name, change) => {
    expect(turnToRequestSuggestionFor({ ...asking, ...change })).toBeNull();
  });

  it("asks again for a later turn", () => {
    expect(turnToRequestSuggestionFor({ ...asking, turnKey: "a2", slot: ready })).toBe("a2");
  });
});

describe("settleSuggestionResponse", () => {
  const arriving = {
    slot: { phase: "pending", turnKey: "a1" } as SuggestionSlot,
    agentId: "agent-1",
    requestedTurnKey: "a1",
    currentTurnKey: "a1",
    composerText: "",
    text: "Run the tests",
  };

  it("keeps a suggestion for the turn it was asked about", () => {
    expect(settleSuggestionResponse(arriving)).toEqual(ready);
  });

  it.each([
    ["the host had nothing to suggest", { text: null }],
    ["the user typed while it was generating", { composerText: "no" }],
    ["the user sent a message", { currentTurnKey: null }],
    ["another turn finished", { currentTurnKey: "a2" }],
  ] as const)("drops the answer when %s", (_name, change) => {
    expect(settleSuggestionResponse({ ...arriving, ...change })).toEqual({
      phase: "closed",
      turnKey: "a1",
    });
  });

  it("leaves a suggestion the user dismissed while it was generating", () => {
    const slot: SuggestionSlot = { phase: "closed", turnKey: "a1" };
    expect(settleSuggestionResponse({ ...arriving, slot })).toBe(slot);
  });

  it("leaves a newer turn's request alone", () => {
    const slot: SuggestionSlot = { phase: "pending", turnKey: "a2" };
    expect(settleSuggestionResponse({ ...arriving, slot, currentTurnKey: "a2" })).toBe(slot);
  });
});

describe("visibleSuggestion", () => {
  it("shows a suggestion for the latest finished turn", () => {
    expect(visibleSuggestion({ slot: ready, turnKey: "a1", enabled: true })).toBe("Run the tests");
  });

  it.each([
    ["a new turn started", { turnKey: null }],
    ["a later turn finished", { turnKey: "a2" }],
    ["suggestions are off", { enabled: false }],
    ["the request is still pending", { slot: { phase: "pending", turnKey: "a1" } }],
    ["it was dismissed", { slot: { phase: "closed", turnKey: "a1" } }],
  ] as const)("shows nothing when %s", (_name, change) => {
    expect(visibleSuggestion({ slot: ready, turnKey: "a1", enabled: true, ...change })).toBeNull();
  });
});

describe("resolveSuggestionKeyAction", () => {
  const press = (key: string, text = "", hasModifier = false) => ({
    key,
    hasModifier,
    input: { text },
  });

  it("accepts the showing suggestion on Tab in an empty composer", () => {
    expect(resolveSuggestionKeyAction(press("Tab"), "Run the tests")).toBe("accept");
  });

  it("dismisses the showing suggestion on Escape", () => {
    expect(resolveSuggestionKeyAction(press("Escape"), "Run the tests")).toBe("dismiss");
  });

  it.each([
    ["Tab with no suggestion", press("Tab"), null],
    ["Escape with no suggestion", press("Escape"), null],
    ["Shift+Tab", press("Tab", "", true), "Run the tests"],
    ["Tab once the composer holds text", press("Tab", " "), "Run the tests"],
    ["any other key", press("a"), "Run the tests"],
  ])("leaves %s to the composer", (_name, event, suggestion) => {
    expect(resolveSuggestionKeyAction(event, suggestion)).toBeNull();
  });
});
