import type { StreamItem } from "@/types/stream";

/** The next message suggested for one agent. It belongs to the turn it was generated for. */
export interface ComposerSuggestion {
  agentId: string;
  turnKey: string;
  text: string;
}

/**
 * What the app holds for an agent's latest finished turn. A turn gets one request: every phase
 * names its turn, and a turn that has a slot is never asked about again.
 */
export type SuggestionSlot =
  | { phase: "pending"; turnKey: string }
  | { phase: "ready"; suggestion: ComposerSuggestion }
  | { phase: "closed"; turnKey: string };

export function slotTurnKey(slot: SuggestionSlot): string {
  return slot.phase === "ready" ? slot.suggestion.turnKey : slot.turnKey;
}

/**
 * Names the turn an agent just finished: the assistant message that ended it. Null while a turn
 * runs and once the user has sent something after that message. `head` follows `tail`.
 */
export function resolveFinishedTurnKey(input: {
  isTurnActive: boolean;
  tail: readonly StreamItem[];
  head: readonly StreamItem[];
}): string | null {
  if (input.isTurnActive) return null;
  for (const items of [input.head, input.tail]) {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];
      if (item.kind === "assistant_message") return item.id;
      if (item.kind === "user_message") return null;
    }
  }
  return null;
}

/** The turn to request a suggestion for, or null when no request should go out. */
export function turnToRequestSuggestionFor(input: {
  hostSupportsSuggestions: boolean;
  settingEnabled: boolean;
  turnJustEnded: boolean;
  turnKey: string | null;
  composerVisible: boolean;
  composerText: string;
  slot: SuggestionSlot | undefined;
}): string | null {
  if (!input.hostSupportsSuggestions || !input.settingEnabled) return null;
  if (!input.turnJustEnded || input.turnKey === null) return null;
  if (!input.composerVisible || input.composerText.length > 0) return null;
  if (input.slot && slotTurnKey(input.slot) === input.turnKey) return null;
  return input.turnKey;
}

/**
 * The slot after a response arrives. A response is kept only while its request is still the
 * agent's pending one, the turn it asked about is still the latest, and the composer is empty.
 */
export function settleSuggestionResponse(input: {
  slot: SuggestionSlot | undefined;
  agentId: string;
  requestedTurnKey: string;
  currentTurnKey: string | null;
  composerText: string;
  text: string | null;
}): SuggestionSlot | undefined {
  const { slot, requestedTurnKey } = input;
  if (slot?.phase !== "pending" || slot.turnKey !== requestedTurnKey) return slot;
  if (
    input.text === null ||
    input.currentTurnKey !== requestedTurnKey ||
    input.composerText.length > 0
  ) {
    return { phase: "closed", turnKey: requestedTurnKey };
  }
  return {
    phase: "ready",
    suggestion: { agentId: input.agentId, turnKey: requestedTurnKey, text: input.text },
  };
}

/** The suggestion to show as ghost text, or null. */
export function visibleSuggestion(input: {
  slot: SuggestionSlot | undefined;
  turnKey: string | null;
  enabled: boolean;
}): string | null {
  if (!input.enabled || input.slot?.phase !== "ready") return null;
  return input.slot.suggestion.turnKey === input.turnKey ? input.slot.suggestion.text : null;
}

export type SuggestionKeyAction = "accept" | "dismiss";

/** What a key press in the composer does to the showing suggestion; null leaves the key alone. */
export function resolveSuggestionKeyAction(
  event: { key: string; hasModifier: boolean; input: { text: string } },
  suggestion: string | null,
): SuggestionKeyAction | null {
  if (suggestion === null || event.hasModifier) return null;
  if (event.key === "Escape") return "dismiss";
  if (event.key === "Tab" && event.input.text.length === 0) return "accept";
  return null;
}
