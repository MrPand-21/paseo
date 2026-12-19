import { create } from "zustand";
import type { SuggestionSlot } from "./model";

interface ComposerSuggestionState {
  /** One slot per agent, keyed by host and agent. Held in memory only. */
  slots: Record<string, SuggestionSlot | undefined>;
}

export const useComposerSuggestionStore = create<ComposerSuggestionState>(() => ({ slots: {} }));

export function suggestionSlotKey(serverId: string, agentId: string): string {
  return `${serverId}:${agentId}`;
}

export function readSuggestionSlot(key: string): SuggestionSlot | undefined {
  return useComposerSuggestionStore.getState().slots[key];
}

export function writeSuggestionSlot(key: string, slot: SuggestionSlot | undefined): void {
  if (readSuggestionSlot(key) === slot) return;
  useComposerSuggestionStore.setState((state) => ({ slots: { ...state.slots, [key]: slot } }));
}
