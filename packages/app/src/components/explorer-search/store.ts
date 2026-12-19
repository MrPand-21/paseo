import { create } from "zustand";

export type ExplorerSearchScope = "file" | "repository";

export interface ExplorerSearchOptions {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  scope: ExplorerSearchScope;
}

export const DEFAULT_EXPLORER_SEARCH_OPTIONS: ExplorerSearchOptions = {
  query: "",
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  scope: "repository",
};

interface ExplorerSearchState {
  optionsByWorkspace: Record<string, ExplorerSearchOptions>;
  /** Bumped by the Search shortcut, so an open Search tab takes focus again. */
  focusRequest: number;
  setOptions: (workspaceKey: string, patch: Partial<ExplorerSearchOptions>) => void;
  requestFocus: () => void;
}

export const useExplorerSearchStore = create<ExplorerSearchState>((set) => ({
  optionsByWorkspace: {},
  focusRequest: 0,
  setOptions: (workspaceKey, patch) =>
    set((state) => ({
      optionsByWorkspace: {
        ...state.optionsByWorkspace,
        [workspaceKey]: {
          ...(state.optionsByWorkspace[workspaceKey] ?? DEFAULT_EXPLORER_SEARCH_OPTIONS),
          ...patch,
        },
      },
    })),
  requestFocus: () => set((state) => ({ focusRequest: state.focusRequest + 1 })),
}));

export function useExplorerSearchOptions(workspaceKey: string): ExplorerSearchOptions {
  return useExplorerSearchStore(
    (state) => state.optionsByWorkspace[workspaceKey] ?? DEFAULT_EXPLORER_SEARCH_OPTIONS,
  );
}
