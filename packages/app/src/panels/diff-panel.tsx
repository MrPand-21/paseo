import { useTranslation } from "react-i18next";
import FileDiff from "lucide-react-native/icons/file-diff";
import GitCommitHorizontal from "lucide-react-native/icons/git-commit-horizontal";
import { withUnistyles } from "react-native-unistyles";
import { createLazyPanel } from "@/panels/lazy-panel";
import { PanelLoading } from "@/panels/panel-loading";
import {
  definePanel,
  type PanelDescriptor,
  type PanelDescriptorContext,
  type PanelPresentation,
} from "@/panels/panel-registry";
import { useUncommittedFileCount } from "@/git/use-uncommitted-file-count";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import { commitDiffTabLabel } from "@/panels/tab-labels";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";

const ThemedFileDiff = withUnistyles(FileDiff);
const ThemedGitCommitHorizontal = withUnistyles(GitCommitHorizontal);

// Diff panels pull in DiffDocument, ChangesSurface, and diff review models, so load their
// implementation on first render rather than shipping them in the entry bundle.
const ChangesPanel = createLazyPanel(
  async () => (await import("./diff-panel-content")).ChangesPanel,
  <PanelLoading testID="changes-panel-loading" />,
);

const CommitDiffPanel = createLazyPanel(
  async () => (await import("./diff-panel-content")).CommitDiffPanel,
  <PanelLoading testID="commit-diff-panel-loading" />,
);

const workingDiffPresentation = {
  label: (t) => t("panels.diff.diffLabel"),
  subtitle: (t) => t("panels.diff.changesSubtitle"),
  tooltip: (t) => t("panels.diff.changesSubtitle"),
  icon: ThemedFileDiff,
} satisfies PanelPresentation;

const changesTreePresentation = {
  label: (t) => t("panels.diff.changesLabel"),
  subtitle: (t) => t("panels.diff.changesSubtitle"),
  tooltip: (t) => t("panels.diff.changesSubtitle"),
  icon: ThemedFileDiff,
} satisfies PanelPresentation;

function useChangesTreePanelDescriptor(
  _target: Extract<WorkspaceTabTarget, { kind: "changes_tree" }>,
  { serverId, workspaceId }: PanelDescriptorContext,
): PanelDescriptor {
  const { t } = useTranslation();
  const cwd = useWorkspaceDirectory(serverId, workspaceId) ?? "";
  const count = useUncommittedFileCount({ serverId, cwd });
  return {
    label: changesTreePresentation.label(t),
    subtitle: changesTreePresentation.subtitle(t),
    tooltip: changesTreePresentation.tooltip(t),
    titleState: "ready",
    icon: changesTreePresentation.icon,
    statusBucket: null,
    count,
  };
}

function useCommitDiffPanelDescriptor(
  target: Extract<WorkspaceTabTarget, { kind: "commit_diff" }>,
): PanelDescriptor {
  const { t } = useTranslation();
  return {
    label: commitDiffTabLabel(target.sha),
    subtitle: t("panels.diff.commitSubtitle"),
    tooltip: target.sha,
    titleState: "ready",
    icon: ThemedGitCommitHorizontal,
    statusBucket: null,
  };
}

export const workingDiffPanelRegistration = definePanel("working_diff", {
  component: ChangesPanel,
  presentation: workingDiffPresentation,
});

export const changesTreePanelRegistration = definePanel("changes_tree", {
  component: ChangesPanel,
  presentation: changesTreePresentation,
  useDescriptor: useChangesTreePanelDescriptor,
});

export const commitDiffPanelRegistration = definePanel("commit_diff", {
  component: CommitDiffPanel,
  useDescriptor: useCommitDiffPanelDescriptor,
});
