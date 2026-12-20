import { useCallback, useEffect, useRef } from "react";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { ComposerKeyPressEvent } from "@/composer/input/input";
import type { ComposerTextSource } from "@/composer/text-source";
import { isWeb } from "@/constants/platform";
import { useSettings } from "@/hooks/use-settings";
import { useHardwareKeyboardPresent } from "@/keyboard";
import { useHostFeature } from "@/runtime/host-features";
import { selectAgentTimelineTurnPresentation, useSessionStore } from "@/stores/session-store";
import {
  resolveFinishedTurnKey,
  resolveSuggestionKeyAction,
  settleSuggestionResponse,
  slotTurnKey,
  turnToRequestSuggestionFor,
  visibleSuggestion,
} from "./model";
import {
  readSuggestionSlot,
  suggestionSlotKey,
  useComposerSuggestionStore,
  writeSuggestionSlot,
} from "./store";

// The daemon gives its model 45 seconds per attempt.
const SUGGESTION_REQUEST_TIMEOUT_MS = 60_000;
const NO_ITEMS: readonly never[] = [];

type SessionStoreState = ReturnType<typeof useSessionStore.getState>;

function isTimelineTurnActive(state: SessionStoreState, serverId: string, agentId: string) {
  return selectAgentTimelineTurnPresentation(state.sessions[serverId], agentId).isActive;
}

function selectFinishedTurnKey(
  state: SessionStoreState,
  serverId: string,
  agentId: string,
): string | null {
  const session = state.sessions[serverId];
  return resolveFinishedTurnKey({
    isTurnActive: isTimelineTurnActive(state, serverId, agentId),
    tail: session?.agentStreamTail.get(agentId) ?? NO_ITEMS,
    head: session?.agentStreamHead.get(agentId) ?? NO_ITEMS,
  });
}

function closeSuggestion(slotKey: string): void {
  const slot = readSuggestionSlot(slotKey);
  if (!slot || slot.phase === "closed") return;
  writeSuggestionSlot(slotKey, { phase: "closed", turnKey: slotTurnKey(slot) });
}

async function requestSuggestion(input: {
  client: DaemonClient;
  serverId: string;
  agentId: string;
  turnKey: string;
  textSource: ComposerTextSource;
}): Promise<void> {
  const { client, serverId, agentId, turnKey } = input;
  const slotKey = suggestionSlotKey(serverId, agentId);
  writeSuggestionSlot(slotKey, { phase: "pending", turnKey });
  const text = await client
    .suggestComposerNextMessage(agentId, { timeout: SUGGESTION_REQUEST_TIMEOUT_MS })
    .then(
      (payload) => payload.suggestion,
      () => null,
    );
  writeSuggestionSlot(
    slotKey,
    settleSuggestionResponse({
      slot: readSuggestionSlot(slotKey),
      agentId,
      requestedTurnKey: turnKey,
      currentTurnKey: selectFinishedTurnKey(useSessionStore.getState(), serverId, agentId),
      composerText: input.textSource.getSnapshot(),
      text,
    }),
  );
}

/**
 * Plaion fork: the next message suggested for this composer's agent, shown as ghost text.
 * Asks the host once when the agent finishes a turn in front of the user, and holds the answer
 * until the user accepts it, types, dismisses it, or another turn starts.
 */
export function useComposerSuggestion(input: {
  serverId: string;
  agentId: string;
  client: DaemonClient | null;
  textSource: ComposerTextSource;
  /** The composer is a chat composer the user can see. */
  isVisible: boolean;
  onAccept: (text: string) => void;
}): {
  text: string | null;
  handleKeyPress: (event: ComposerKeyPressEvent) => boolean;
  handleTextChange: (text: string) => void;
} {
  const { serverId, agentId, client, textSource, isVisible, onAccept } = input;
  const slotKey = suggestionSlotKey(serverId, agentId);
  // Tab accepts a suggestion, so only a keyboard on the web offers one.
  const hasTabKey = useHardwareKeyboardPresent() && isWeb;
  const hostSupportsSuggestions = useHostFeature(serverId, "plaionComposerSuggestion") && hasTabKey;
  const settingEnabled = useSettings((settings) => settings.composerSuggestionsEnabled);
  const enabled = hostSupportsSuggestions && settingEnabled;

  const isTurnActive = useSessionStore(
    (state) => enabled && isTimelineTurnActive(state, serverId, agentId),
  );
  const turnKey = useSessionStore((state) =>
    enabled ? selectFinishedTurnKey(state, serverId, agentId) : null,
  );
  const slot = useComposerSuggestionStore((state) => (enabled ? state.slots[slotKey] : undefined));
  const text = visibleSuggestion({ slot, turnKey, enabled });

  const wasTurnActiveRef = useRef(isTurnActive);
  useEffect(() => {
    const turnJustEnded = wasTurnActiveRef.current && !isTurnActive;
    wasTurnActiveRef.current = isTurnActive;
    const requestTurnKey = turnToRequestSuggestionFor({
      hostSupportsSuggestions,
      settingEnabled,
      turnJustEnded,
      turnKey,
      composerVisible: isVisible,
      composerText: textSource.getSnapshot(),
      slot: readSuggestionSlot(slotKey),
    });
    if (requestTurnKey === null || !client) return;
    void requestSuggestion({ client, serverId, agentId, turnKey: requestTurnKey, textSource });
  }, [
    agentId,
    client,
    hostSupportsSuggestions,
    isTurnActive,
    isVisible,
    serverId,
    settingEnabled,
    slotKey,
    textSource,
    turnKey,
  ]);

  // Typing answers the turn, so its suggestion is over.
  useEffect(() => {
    if (!enabled) return;
    return textSource.subscribe(() => {
      if (textSource.getSnapshot().length > 0) closeSuggestion(slotKey);
    });
  }, [enabled, slotKey, textSource]);

  const handleKeyPress = useCallback(
    (event: ComposerKeyPressEvent) => {
      const action = resolveSuggestionKeyAction(event, text);
      if (action === null || text === null) return false;
      event.preventDefault();
      closeSuggestion(slotKey);
      if (action === "accept") onAccept(text);
      return true;
    },
    [onAccept, slotKey, text],
  );

  // The draft publishes typed text after the next paint, so a character typed and deleted within
  // one frame never reaches the subscription above.
  const handleTextChange = useCallback(
    (typed: string) => {
      if (typed.length > 0) closeSuggestion(slotKey);
    },
    [slotKey],
  );

  return { text, handleKeyPress, handleTextChange };
}
