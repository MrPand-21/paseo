import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import Sparkles from "lucide-react-native/icons/sparkles";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { FormTextInput } from "@/components/ui/form-field";
import { useMenuTrigger } from "@/components/ui/menu";
import { Shortcut } from "@/components/ui/shortcut";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isWeb } from "@/constants/platform";
import { GitActionMenuItem } from "@/git/actions-split-button";
import {
  isGitActionBlocked,
  smartCommitAction,
  splitChangesCommitActions,
} from "@/git/changes-commit-actions";
import {
  selectCommitMessageDraft,
  setCommitMessageDraft,
  useCommitMessageDraftStore,
} from "@/git/commit-message-draft";
import type { GitAction, GitActions } from "@/git/policy";
import {
  readSmartCommitInput,
  resolveSmartCommitState,
  type SmartCommitState,
} from "@/git/smart-commit-state";
import { useGitActionRunner } from "@/git/use-actions";
import { useCheckoutStatusQuery } from "@/git/use-status-query";
import { useToast } from "@/contexts/toast-context";
import { useShortcutKeys } from "@/keyboard";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import type { ShortcutKey } from "@/utils/format-shortcut";

const COMMIT_SHORTCUT: ShortcutKey[] = ["mod", "Enter"];
const MAX_MESSAGE_LINES = 6;
// "Commit" and the hint need about 130 px. The hint hides below this width and while a commit
// runs, so the label is never the part that gives way.
const HINT_MIN_BUTTON_WIDTH = 150;

interface ChangesCommitSectionProps {
  serverId: string;
  cwd: string;
  gitActions: GitActions;
  /** The pane sits in the Explorer sidebar, so the section takes the sidebar surface. */
  sidebarSurface: boolean;
}

function webInputElement(input: EditingTextInputHandle | null): HTMLElement | null {
  if (!isWeb || typeof HTMLElement === "undefined" || !input) return null;
  const element = input.getNativeRef();
  return element instanceof HTMLElement ? element : null;
}

function actionLabel(action: GitAction): string {
  if (action.status === "pending") return action.pendingLabel;
  if (action.status === "success") return action.successLabel;
  return action.label;
}

/**
 * Commit, pull and push from the Changes pane. One smart button picks the step the repo needs and
 * runs the action the git policy built, so its availability, busy state and error toast are the
 * policy's own. The menu holds every other action.
 */
export function ChangesCommitSection({
  serverId,
  cwd,
  gitActions,
  sidebarSurface,
}: ChangesCommitSectionProps) {
  const { t } = useTranslation();
  const runGitAction = useGitActionRunner();
  const inputRef = useRef<EditingTextInputHandle | null>(null);
  const target = useMemo(() => ({ serverId, cwd }), [serverId, cwd]);
  const draft = useCommitMessageDraftStore(
    useMemo(() => selectCommitMessageDraft(target), [target]),
  );
  const actions = useMemo(() => splitChangesCommitActions(gitActions), [gitActions]);
  const commitAction = actions.commit;
  const { status } = useCheckoutStatusQuery({ serverId, cwd });
  const smartState = useMemo<SmartCommitState>(
    () =>
      status?.isGit ? resolveSmartCommitState(readSmartCommitInput(status)) : { kind: "commit" },
    [status],
  );
  const smartAction = smartCommitAction(smartState, actions);
  const recap = useCommitRecap({ serverId, cwd, target });

  // The web textarea does not grow with its text. The stylesheet caps the height.
  const fitMessageHeight = useCallback(() => {
    const element = webInputElement(inputRef.current);
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, []);

  const handleChangeText = useCallback(
    (text: string) => {
      setCommitMessageDraft(target, text);
      fitMessageHeight();
    },
    [fitMessageHeight, target],
  );

  // The draft changes without typing when a commit lands or the pane moves to another workspace.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    if (input.getText() !== draft) {
      if (draft) {
        input.replaceText(draft);
      } else {
        input.reset();
      }
    }
    fitMessageHeight();
  }, [draft, fitMessageHeight]);

  const handleCommit = useCallback(() => {
    if (commitAction) runGitAction(commitAction);
  }, [commitAction, runGitAction]);
  const handleSmartPress = useCallback(() => {
    if (smartAction) runGitAction(smartAction);
  }, [runGitAction, smartAction]);

  useEffect(() => {
    const element = webInputElement(inputRef.current);
    if (!element) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.shiftKey) return;
      if (!event.metaKey && !event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      handleCommit();
    };
    element.addEventListener("keydown", handleKeyDown);
    return () => element.removeEventListener("keydown", handleKeyDown);
  }, [handleCommit]);

  const sectionStyle = useMemo(
    () => [styles.section, sidebarSurface ? styles.sectionSidebar : null],
    [sidebarSurface],
  );
  return (
    <View style={sectionStyle} testID="changes-commit-section" onLayout={fitMessageHeight}>
      <View style={styles.messageRow}>
        <View style={styles.messageField}>
          <FormTextInput
            ref={inputRef}
            size="sm"
            multiline
            numberOfLines={1}
            initialValue={draft}
            onChangeText={handleChangeText}
            placeholder={t("workspace.git.commitBox.placeholder")}
            accessibilityLabel={t("workspace.git.commitBox.label")}
            frameStyle={sidebarSurface ? styles.messageFrameSidebar : null}
            inputStyle={styles.messageInput}
            testID="changes-commit-message"
          />
        </View>
        {recap.supported ? (
          <RecapButton
            busy={recap.busy}
            disabled={smartState.kind !== "commit"}
            onPress={recap.generate}
          />
        ) : null}
      </View>
      <View style={styles.actions}>
        <SmartButton state={smartState} action={smartAction} onPress={handleSmartPress} />
        <MoreActionsMenu actions={actions.more} />
      </View>
    </View>
  );
}

function formatCounts(state: SmartCommitState): string {
  switch (state.kind) {
    case "push":
      return `↑${state.ahead}`;
    case "pull":
      return `↓${state.behind}`;
    case "sync":
      return `↑${state.ahead} ↓${state.behind}`;
    case "commit":
    case "up-to-date":
      return "";
  }
}

function useSmartLabel(state: SmartCommitState, action: GitAction | null): string {
  const { t } = useTranslation();
  if (action && action.status !== "idle") return actionLabel(action);
  if (state.kind === "up-to-date") return t("workspace.git.smartButton.upToDate");
  if (!action) return t("workspace.git.actions.commit.label");
  const label = state.kind === "sync" ? t("workspace.git.smartButton.sync") : action.label;
  const counts = formatCounts(state);
  return counts ? `${label} ${counts}` : label;
}

function SmartButton({
  state,
  action,
  onPress,
}: {
  state: SmartCommitState;
  action: GitAction | null;
  onPress: () => void;
}) {
  const [width, setWidth] = useState<number | null>(null);
  const label = useSmartLabel(state, action);
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
    [],
  );
  const showHint =
    state.kind === "commit" &&
    action?.status === "idle" &&
    width !== null &&
    width >= HINT_MIN_BUTTON_WIDTH;
  const trailing = useMemo(
    () => (showHint ? <Shortcut keys={COMMIT_SHORTCUT} /> : undefined),
    [showHint],
  );

  const button = (
    <Button
      variant="default"
      size="sm"
      style={styles.primaryButton}
      textStyle={styles.primaryLabel}
      numberOfLines={1}
      disabled={isGitActionBlocked(action)}
      loading={action?.status === "pending"}
      trailing={trailing}
      onLayout={handleLayout}
      onPress={onPress}
      testID="changes-commit-button"
    >
      {label}
    </Button>
  );
  if (!action?.unavailableMessage) return button;

  // A disabled button takes no hover, so the wrapper carries the reason it is unavailable.
  return (
    <Tooltip delayDuration={300} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger asChild>
        <View style={styles.primaryWrapper}>{button}</View>
      </TooltipTrigger>
      <TooltipContent side="bottom" testID="changes-commit-button-reason">
        <Text style={styles.tooltipText}>{action.unavailableMessage}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

function useCommitRecap(input: {
  serverId: string;
  cwd: string;
  target: { serverId: string; cwd: string };
}) {
  const { serverId, cwd, target } = input;
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const supported = useHostFeature(serverId, "plaionCommitRecap");
  const [busy, setBusy] = useState(false);
  const pendingRef = useRef<AbortController | null>(null);

  useEffect(() => () => pendingRef.current?.abort(), [target]);

  const generate = useCallback(async () => {
    if (!client || pendingRef.current) return;
    const controller = new AbortController();
    pendingRef.current = controller;
    setBusy(true);
    try {
      const payload = await client.requestPlaionCommitRecap({ cwd, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (payload.message) {
        setCommitMessageDraft(target, payload.message);
      } else {
        toast.error(payload.error ?? t("workspace.git.commitBox.recapFailed"));
      }
    } catch {
      if (!controller.signal.aborted) toast.error(t("workspace.git.commitBox.recapFailed"));
    } finally {
      pendingRef.current = null;
      setBusy(false);
    }
  }, [client, cwd, t, target, toast]);

  return { supported, busy, generate };
}

function RecapButton({
  busy,
  disabled,
  onPress,
}: {
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const label = t("workspace.git.commitBox.recap");
  return (
    <Tooltip delayDuration={300} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger asChild>
        <View>
          <Button
            variant="outline"
            size="sm"
            leftIcon={Sparkles}
            loading={busy}
            disabled={disabled}
            accessibilityLabel={label}
            onPress={onPress}
            testID="changes-commit-recap"
          />
        </View>
      </TooltipTrigger>
      <TooltipContent side="top">
        <Text style={styles.tooltipText}>{label}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

function MoreActionsMenu({ actions }: { actions: GitAction[] }) {
  const runGitAction = useGitActionRunner();
  const archiveShortcutKeys = useShortcutKeys("paseo/workspace.archive");
  if (actions.length === 0) return null;
  return (
    <DropdownMenu>
      <MoreActionsTrigger />
      <DropdownMenuContent align="end" testID="changes-commit-more-menu">
        {actions.map((action, index) => (
          <GitActionMenuItem
            key={action.id}
            action={action}
            onSelect={runGitAction}
            archiveShortcutKeys={archiveShortcutKeys}
            needsSeparator={action.startsGroup}
            showSeparator={index > 0}
            closeOnSelect={closesMenuOnSelect(action)}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Archive leaves the workspace and an action that only opens a link has no progress to show, so
 * both close the menu. An open menu would also swallow the next click while the host checks the
 * archive. The rest keep it open to show their progress.
 */
function closesMenuOnSelect(action: GitAction): boolean {
  if (action.id === "archive-workspace") return true;
  return (
    action.status === "idle" &&
    action.id === "pr" &&
    action.label === action.pendingLabel &&
    action.label === action.successLabel
  );
}

function MoreActionsTrigger() {
  const { t } = useTranslation();
  const trigger = useMenuTrigger();
  const accessibilityState = useMemo(() => ({ expanded: trigger.open }), [trigger.open]);
  return (
    <Button
      {...trigger.webProps}
      ref={trigger.ref}
      variant="outline"
      size="sm"
      leftIcon={Ellipsis}
      accessibilityLabel={t("workspace.git.actions.moreActions")}
      accessibilityState={accessibilityState}
      onPress={trigger.onPress}
      testID="changes-commit-more"
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  section: {
    flexShrink: 0,
    gap: theme.spacing[2],
    padding: theme.spacing[2],
    backgroundColor: theme.colors.surface0,
    borderBottomWidth: theme.borderWidth[1],
    borderBottomColor: theme.colors.border,
  },
  sectionSidebar: {
    backgroundColor: theme.colors.surfaceSidebar,
  },
  // The field's own fill is the sidebar's color in light themes, so it would not show there.
  messageFrameSidebar: {
    backgroundColor: theme.colors.interactionHighlight,
  },
  messageInput: {
    maxHeight: Math.round(theme.fontSize.sm * 1.4) * MAX_MESSAGE_LINES,
  },
  messageRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[1],
  },
  messageField: {
    flex: 1,
    minWidth: 0,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
  },
  primaryWrapper: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
  },
  primaryButton: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
  },
  primaryLabel: {
    flexShrink: 1,
    minWidth: 0,
  },
  tooltipText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.popoverForeground,
  },
}));
