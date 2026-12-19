import { useCallback, useEffect, useMemo, useRef } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import Download from "lucide-react-native/icons/download";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import Upload from "lucide-react-native/icons/upload";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { FormTextInput } from "@/components/ui/form-field";
import { useMenuTrigger } from "@/components/ui/menu";
import { Shortcut } from "@/components/ui/shortcut";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isWeb } from "@/constants/platform";
import { GitActionMenuItem } from "@/git/actions-split-button";
import { isGitActionBlocked, splitChangesCommitActions } from "@/git/changes-commit-actions";
import {
  selectCommitMessageDraft,
  setCommitMessageDraft,
  useCommitMessageDraftStore,
} from "@/git/commit-message-draft";
import type { GitAction, GitActions } from "@/git/policy";
import { useGitActionRunner } from "@/git/use-actions";
import { useShortcutKeys } from "@/keyboard";
import type { ShortcutKey } from "@/utils/format-shortcut";

const COMMIT_SHORTCUT: ShortcutKey[] = ["mod", "Enter"];
const MAX_MESSAGE_LINES = 6;

type SyncIcon = typeof Download;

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
 * Commit, pull and push from the Changes pane. Every button runs the action the git policy
 * built, so its availability, busy state and error toast are the policy's own.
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
  const commitShortcut = useMemo(() => <Shortcut keys={COMMIT_SHORTCUT} />, []);

  return (
    <View style={sectionStyle} testID="changes-commit-section" onLayout={fitMessageHeight}>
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
      <View style={styles.actions}>
        <Button
          variant="default"
          size="sm"
          style={styles.commitButton}
          disabled={isGitActionBlocked(commitAction)}
          loading={commitAction?.status === "pending"}
          trailing={commitShortcut}
          onPress={handleCommit}
          testID="changes-commit-button"
        >
          {commitAction ? actionLabel(commitAction) : t("workspace.git.actions.commit.label")}
        </Button>
        <SyncButton action={actions.pull} icon={Download} testID="changes-pull-button" />
        <SyncButton action={actions.push} icon={Upload} testID="changes-push-button" />
        <MoreActionsMenu actions={actions.more} />
      </View>
    </View>
  );
}

function SyncButton({
  action,
  icon,
  testID,
}: {
  action: GitAction | null;
  icon: SyncIcon;
  testID: string;
}) {
  const runGitAction = useGitActionRunner();
  const handlePress = useCallback(() => {
    if (action) runGitAction(action);
  }, [action, runGitAction]);
  if (!action) return null;

  const button = (
    <Button
      variant="outline"
      size="sm"
      leftIcon={icon}
      disabled={isGitActionBlocked(action)}
      loading={action.status === "pending"}
      onPress={handlePress}
      testID={testID}
    >
      {actionLabel(action)}
    </Button>
  );
  if (!action.unavailableMessage) return button;

  // A disabled button takes no hover, so the wrapper carries the reason it is unavailable.
  return (
    <Tooltip delayDuration={300} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger asChild>
        <View>{button}</View>
      </TooltipTrigger>
      <TooltipContent side="bottom" testID={`${testID}-reason`}>
        <Text style={styles.tooltipText}>{action.unavailableMessage}</Text>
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
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
  },
  commitButton: {
    flex: 1,
    minWidth: 0,
  },
  tooltipText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.popoverForeground,
  },
}));
