import type { TFunction } from "i18next";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, Text, View } from "react-native";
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
import { SearchField } from "@/components/ui/search-field";
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import { useIsCompactFormFactor } from "@/constants/layout";
import type { WorkspaceRef } from "@/workspace/ref";
import { flattenSearchGroups, groupSearchMatches, type SearchListRow } from "./group-matches";
import {
  useExplorerSearchOptions,
  useExplorerSearchStore,
  type ExplorerSearchScope,
} from "./store";
import {
  useExplorerSearch,
  type ExplorerSearchResult,
  type ExplorerSearchState,
} from "./use-explorer-search";

const ThemedCaseSensitive = withUnistyles(CaseSensitive);
const ThemedWholeWord = withUnistyles(WholeWord);
const ThemedRegex = withUnistyles(Regex);

interface ExplorerSearchPaneProps {
  workspace: WorkspaceRef;
  workspaceRoot: string;
  onOpenMatch: (path: string, line: number) => void;
}

function MatchRow({
  match,
  onOpen,
}: {
  match: Extract<SearchListRow, { kind: "match" }>["match"];
  onOpen: (path: string, line: number) => void;
}) {
  const handlePress = useCallback(() => onOpen(match.path, match.line), [match, onOpen]);
  const [isHovered, setIsHovered] = useState(false);
  const handlePointerEnter = useCallback(() => setIsHovered(true), []);
  const handlePointerLeave = useCallback(() => setIsHovered(false), []);
  const ranges = useMemo(
    () => match.ranges.map(([start, end]) => ({ start, length: end - start })),
    [match.ranges],
  );
  return (
    <PressRow
      style={[
        workspaceTreeRowStyles.row,
        styles.matchRow,
        isHovered && workspaceTreeRowStyles.active,
      ]}
      highlightStyle={workspaceTreeRowStyles.active}
      contentStyle={styles.matchContent}
      onPress={handlePress}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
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
        <View style={styles.fileIcon}>
          <MaterialFileIcon fileName={group.name} size={WORKSPACE_TREE_ICON_SIZE} />
        </View>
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
  const { state, activeFilePath, unsavedEdits } = useExplorerSearch({
    workspace,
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

  const scopeOptions = useMemo<SegmentedControlOption<ExplorerSearchScope>[]>(
    () => [
      {
        value: "file",
        label: t("workspace.fileExplorer.search.scopeFile"),
        testID: "explorer-search-scope-file",
      },
      {
        value: "repository",
        label: t("workspace.fileExplorer.search.scopeRepository"),
        testID: "explorer-search-scope-repository",
      },
    ],
    [t],
  );

  const result = shownResult(state);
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
        <SearchField
          ref={inputRef}
          size="sm"
          fullWidth
          value={options.query}
          onChangeText={handleChangeText}
          placeholder={t("workspace.fileExplorer.search.placeholder")}
          clearAccessibilityLabel={t("workspace.fileExplorer.filter.clear")}
          testID="explorer-search-input"
          clearTestID="explorer-search-clear"
        />
        <View style={styles.optionsRow}>
          <SegmentedControl
            size="sm"
            options={scopeOptions}
            value={options.scope}
            onValueChange={handleScope}
            testID="explorer-search-scope"
          />
          <ToolbarControls style={styles.toggles}>
            <ToolbarButton
              label={t("workspace.fileExplorer.search.matchCase")}
              compact={isCompact}
              selected={options.caseSensitive}
              aria-pressed={options.caseSensitive}
              onPress={toggleCase}
              testID="explorer-search-toggle-case"
            >
              <ThemedCaseSensitive size={iconSize} uniProps={mutedIconColorMapping} />
            </ToolbarButton>
            <ToolbarButton
              label={t("workspace.fileExplorer.search.wholeWord")}
              compact={isCompact}
              selected={options.wholeWord}
              aria-pressed={options.wholeWord}
              onPress={toggleWord}
              testID="explorer-search-toggle-word"
            >
              <ThemedWholeWord size={iconSize} uniProps={mutedIconColorMapping} />
            </ToolbarButton>
            <ToolbarButton
              label={t("workspace.fileExplorer.search.regex")}
              compact={isCompact}
              selected={options.regex}
              aria-pressed={options.regex}
              onPress={toggleRegex}
              testID="explorer-search-toggle-regex"
            >
              <ThemedRegex size={iconSize} uniProps={mutedIconColorMapping} />
            </ToolbarButton>
          </ToolbarControls>
        </View>
      </View>
      {options.scope === "file" && activeFilePath ? (
        <Text style={styles.scopeHint} numberOfLines={1} ellipsizeMode="head">
          {activeFilePath}
        </Text>
      ) : null}
      {unsavedEdits ? (
        <Text style={styles.scopeHint} testID="explorer-search-unsaved">
          {t("workspace.fileExplorer.search.unsavedEdits")}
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
      {result && result.matches.length > 0 ? (
        <>
          <View style={styles.summary} testID="explorer-search-summary">
            <Text style={styles.summaryText}>{summaryText(result, t)}</Text>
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

function shownResult(state: ExplorerSearchState): ExplorerSearchResult | null {
  if (state.status === "done") return state;
  if (state.status === "searching") return state.previous;
  return null;
}

function summaryText(result: ExplorerSearchResult, t: TFunction): string {
  const matches = result.matches.length;
  if (result.fileCount !== 1) {
    return t("workspace.fileExplorer.search.summary", { matches, files: result.fileCount });
  }
  return matches === 1
    ? t("workspace.fileExplorer.search.summaryOneMatch")
    : t("workspace.fileExplorer.search.summaryOneFile", { matches });
}

function describeState(
  state: ExplorerSearchState,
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
  optionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: theme.spacing[1.5],
  },
  toggles: { marginLeft: "auto" },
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
  fileIcon: { flexShrink: 0 },
  fileName: {
    flexShrink: 1,
    minWidth: 0,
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
