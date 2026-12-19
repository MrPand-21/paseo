import type { TFunction } from "i18next";
import { useCallback, useEffect, useMemo, useRef, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, Pressable, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import CaseSensitive from "lucide-react-native/icons/case-sensitive";
import Regex from "lucide-react-native/icons/regex";
import WholeWord from "lucide-react-native/icons/whole-word";
import { PLAION_SEARCH_MAX_MATCHES } from "@getpaseo/protocol/plaion/search";
import { MaterialFileIcon } from "@/components/material-file-icon";
import {
  treeRowPaddingLeft,
  workspaceTreeRowStyles,
  WORKSPACE_TREE_ICON_LABEL_GAP,
  WORKSPACE_TREE_ICON_SIZE,
} from "@/components/tree-primitives";
import { mutedIconColorMapping } from "@/components/ui/icon-color";
import { HighlightedText } from "@/components/ui/highlighted-text";
import {
  paneContentToolbarIconSize,
  ToolbarButton,
  ToolbarControls,
} from "@/components/ui/pane-content-toolbar";
import { PressRow } from "@/components/ui/press-row";
import { EditingTextInput, type EditingTextInputHandle } from "@/components/ui/text-input";
import { useIsCompactFormFactor } from "@/constants/layout";
import type { WorkspaceRef } from "@/workspace/ref";
import { flattenSearchGroups, groupSearchMatches, type SearchListRow } from "./group-matches";
import {
  useExplorerSearchOptions,
  useExplorerSearchStore,
  type ExplorerSearchScope,
} from "./store";
import { useExplorerSearch, type ExplorerSearchResult } from "./use-explorer-search";

const ThemedCaseSensitive = withUnistyles(CaseSensitive);
const ThemedWholeWord = withUnistyles(WholeWord);
const ThemedRegex = withUnistyles(Regex);

interface ExplorerSearchPaneProps {
  workspace: WorkspaceRef;
  workspaceRoot: string;
  onOpenMatch: (path: string, line: number) => void;
}

function ScopeButton({
  scope,
  selected,
  label,
  onSelect,
}: {
  scope: ExplorerSearchScope;
  selected: boolean;
  label: string;
  onSelect: (scope: ExplorerSearchScope) => void;
}) {
  const handlePress = useCallback(() => onSelect(scope), [onSelect, scope]);
  const accessibilityState = useMemo(() => ({ selected }), [selected]);
  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityState={accessibilityState}
      style={[styles.scopeButton, selected && styles.scopeButtonSelected]}
      testID={`explorer-search-scope-${scope}`}
    >
      <Text style={selected ? styles.scopeTextSelected : styles.scopeText}>{label}</Text>
    </Pressable>
  );
}

function MatchRow({
  match,
  onOpen,
}: {
  match: Extract<SearchListRow, { kind: "match" }>["match"];
  onOpen: (path: string, line: number) => void;
}) {
  const handlePress = useCallback(() => onOpen(match.path, match.line), [match, onOpen]);
  const ranges = useMemo(
    () => match.ranges.map(([start, end]) => ({ start, length: end - start })),
    [match.ranges],
  );
  return (
    <PressRow
      style={[workspaceTreeRowStyles.row, styles.matchRow]}
      highlightStyle={workspaceTreeRowStyles.active}
      contentStyle={styles.matchContent}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`${match.path}:${match.line}`}
      testID="explorer-search-match-row"
      pressTestID={`explorer-search-match-${match.path}:${match.line}`}
    >
      <Text style={styles.lineNumber}>{match.line}</Text>
      <HighlightedText
        text={match.text}
        ranges={ranges}
        style={styles.matchText}
        numberOfLines={1}
      />
    </PressRow>
  );
}

function FileRow({ group }: { group: Extract<SearchListRow, { kind: "file" }>["group"] }) {
  return (
    <View style={[workspaceTreeRowStyles.row, styles.fileRow]} testID="explorer-search-file-row">
      <View style={styles.fileInfo}>
        <MaterialFileIcon fileName={group.name} size={WORKSPACE_TREE_ICON_SIZE} />
        <Text style={styles.fileName} numberOfLines={1}>
          {group.name}
        </Text>
        {group.directory ? (
          <Text style={styles.fileDirectory} numberOfLines={1} ellipsizeMode="head">
            {group.directory}
          </Text>
        ) : null}
      </View>
      <Text style={styles.fileCount}>{group.matches.length}</Text>
    </View>
  );
}

function keyOf(row: SearchListRow): string {
  return row.key;
}

export function ExplorerSearchPane({
  workspace,
  workspaceRoot,
  onOpenMatch,
}: ExplorerSearchPaneProps): ReactElement {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const options = useExplorerSearchOptions(workspace.key);
  const setOptions = useExplorerSearchStore((state) => state.setOptions);
  const focusRequest = useExplorerSearchStore((state) => state.focusRequest);
  const inputRef = useRef<EditingTextInputHandle>(null);
  const { state, activeFilePath } = useExplorerSearch({
    serverId: workspace.serverId,
    workspaceKey: workspace.key,
    workspaceRoot,
    options,
  });

  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  const handleChangeText = useCallback(
    (query: string) => setOptions(workspace.key, { query }),
    [setOptions, workspace.key],
  );
  const toggleCase = useCallback(
    () => setOptions(workspace.key, { caseSensitive: !options.caseSensitive }),
    [options.caseSensitive, setOptions, workspace.key],
  );
  const toggleWord = useCallback(
    () => setOptions(workspace.key, { wholeWord: !options.wholeWord }),
    [options.wholeWord, setOptions, workspace.key],
  );
  const toggleRegex = useCallback(
    () => setOptions(workspace.key, { regex: !options.regex }),
    [options.regex, setOptions, workspace.key],
  );
  const handleScope = useCallback(
    (scope: ExplorerSearchScope) => setOptions(workspace.key, { scope }),
    [setOptions, workspace.key],
  );

  const result: ExplorerSearchResult | null =
    state.status === "done" ? state : state.status === "searching" ? state.previous : null;
  const rows = useMemo(
    () => (result ? flattenSearchGroups(groupSearchMatches(result.matches)) : []),
    [result],
  );
  const renderItem = useCallback(
    ({ item }: { item: SearchListRow }) =>
      item.kind === "file" ? (
        <FileRow group={item.group} />
      ) : (
        <MatchRow match={item.match} onOpen={onOpenMatch} />
      ),
    [onOpenMatch],
  );

  const iconSize = paneContentToolbarIconSize(isCompact);
  const message = describeState(state, options.scope, t);

  return (
    <View style={styles.pane} testID="explorer-search-pane">
      <View style={styles.header}>
        <View style={styles.inputFrame}>
          <EditingTextInput
            ref={inputRef}
            initialValue={options.query}
            onChangeText={handleChangeText}
            placeholder={t("workspace.fileExplorer.search.placeholder")}
            placeholderTone="extraMuted"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            style={styles.input}
            testID="explorer-search-input"
          />
          <ToolbarControls>
            <ToolbarButton
              label={t("workspace.fileExplorer.search.matchCase")}
              compact={isCompact}
              selected={options.caseSensitive}
              onPress={toggleCase}
              testID="explorer-search-toggle-case"
            >
              <ThemedCaseSensitive size={iconSize} uniProps={mutedIconColorMapping} />
            </ToolbarButton>
            <ToolbarButton
              label={t("workspace.fileExplorer.search.wholeWord")}
              compact={isCompact}
              selected={options.wholeWord}
              onPress={toggleWord}
              testID="explorer-search-toggle-word"
            >
              <ThemedWholeWord size={iconSize} uniProps={mutedIconColorMapping} />
            </ToolbarButton>
            <ToolbarButton
              label={t("workspace.fileExplorer.search.regex")}
              compact={isCompact}
              selected={options.regex}
              onPress={toggleRegex}
              testID="explorer-search-toggle-regex"
            >
              <ThemedRegex size={iconSize} uniProps={mutedIconColorMapping} />
            </ToolbarButton>
          </ToolbarControls>
        </View>
        <View style={styles.scopeRow}>
          <ScopeButton
            scope="file"
            selected={options.scope === "file"}
            label={t("workspace.fileExplorer.search.scopeFile")}
            onSelect={handleScope}
          />
          <ScopeButton
            scope="repository"
            selected={options.scope === "repository"}
            label={t("workspace.fileExplorer.search.scopeRepository")}
            onSelect={handleScope}
          />
        </View>
      </View>
      {options.scope === "file" && activeFilePath ? (
        <Text style={styles.scopeHint} numberOfLines={1} ellipsizeMode="head">
          {activeFilePath}
        </Text>
      ) : null}
      {message ? (
        <View style={styles.message} testID={message.testID}>
          <Text style={message.isError ? styles.errorText : styles.messageText}>
            {message.text}
          </Text>
          {message.detail ? <Text style={styles.messageDetail}>{message.detail}</Text> : null}
        </View>
      ) : null}
      {result ? (
        <>
          <View style={styles.summary} testID="explorer-search-summary">
            <Text style={styles.summaryText}>
              {t("workspace.fileExplorer.search.summary", {
                matches: result.matches.length,
                files: result.fileCount,
              })}
            </Text>
            {result.truncated ? (
              <Text style={styles.summaryText} testID="explorer-search-truncated">
                {t("workspace.fileExplorer.search.truncated", { limit: PLAION_SEARCH_MAX_MATCHES })}
              </Text>
            ) : null}
          </View>
          <FlatList
            data={rows}
            keyExtractor={keyOf}
            renderItem={renderItem}
            style={[styles.list, state.status === "searching" && styles.listStale]}
            testID="explorer-search-results"
          />
        </>
      ) : null}
    </View>
  );
}

function describeState(
  state: ReturnType<typeof useExplorerSearch>["state"],
  scope: ExplorerSearchScope,
  t: TFunction,
): { text: string; detail?: string; isError?: boolean; testID: string } | null {
  switch (state.status) {
    case "unsupported":
      return {
        text: t("workspace.fileExplorer.search.unsupported"),
        testID: "explorer-search-message",
      };
    case "no-file":
      return { text: t("workspace.fileExplorer.search.noFile"), testID: "explorer-search-message" };
    case "error":
      return {
        text: t(
          state.code === "invalid_regex"
            ? "workspace.fileExplorer.search.invalidRegex"
            : "workspace.fileExplorer.search.failed",
        ),
        detail: state.message,
        isError: true,
        testID: "explorer-search-error",
      };
    case "done":
      return state.matches.length === 0
        ? {
            text: t(
              scope === "file"
                ? "workspace.fileExplorer.search.noMatchesInFile"
                : "workspace.fileExplorer.search.noMatches",
            ),
            testID: "explorer-search-message",
          }
        : null;
    default:
      return null;
  }
}

const styles = StyleSheet.create((theme) => ({
  pane: { flex: 1, minHeight: 0 },
  header: {
    gap: theme.spacing[1.5],
    paddingHorizontal: theme.spacing[2],
    paddingTop: theme.spacing[2],
    paddingBottom: theme.spacing[1.5],
  },
  inputFrame: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.sm,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    paddingLeft: theme.spacing[1.5],
    paddingRight: theme.spacing[0.5],
  },
  input: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    paddingVertical: theme.spacing[1.5],
    outlineWidth: 0,
    outlineColor: "transparent",
  },
  scopeRow: { flexDirection: "row", gap: theme.spacing[1] },
  scopeButton: {
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[0.5],
    borderRadius: theme.borderRadius.sm,
  },
  scopeButtonSelected: { backgroundColor: theme.colors.surfaceSidebarHover },
  scopeText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    userSelect: "none",
  },
  scopeTextSelected: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    userSelect: "none",
  },
  scopeHint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    paddingHorizontal: theme.spacing[2],
    paddingBottom: theme.spacing[1],
  },
  message: { paddingHorizontal: theme.spacing[2], paddingVertical: theme.spacing[1], gap: 2 },
  messageText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  errorText: { color: theme.colors.destructive, fontSize: theme.fontSize.sm },
  messageDetail: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  summary: {
    paddingHorizontal: theme.spacing[2],
    paddingBottom: theme.spacing[1],
    gap: 2,
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: theme.colors.border,
  },
  summaryText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  list: { flex: 1, minHeight: 0 },
  listStale: { opacity: 0.5 },
  fileRow: { paddingLeft: treeRowPaddingLeft(0), gap: WORKSPACE_TREE_ICON_LABEL_GAP },
  fileInfo: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: WORKSPACE_TREE_ICON_LABEL_GAP,
  },
  fileName: {
    flexShrink: 0,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    userSelect: "none",
  },
  fileDirectory: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    userSelect: "none",
  },
  fileCount: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  matchRow: { paddingLeft: treeRowPaddingLeft(1) },
  matchContent: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: WORKSPACE_TREE_ICON_LABEL_GAP,
  },
  lineNumber: {
    minWidth: 28,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "right",
    userSelect: "none",
  },
  matchText: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
