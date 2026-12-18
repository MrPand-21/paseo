import { useCheckoutDiffQuery } from "@/git/use-diff-query";
import { useCheckoutStatusQuery } from "@/git/use-status-query";

interface UseUncommittedFileCountOptions {
  serverId: string;
  cwd: string;
}

/**
 * The number of files with uncommitted changes, or `null` while it is unknown. It reads the same
 * uncommitted diff replica the Changes pane renders, so the count stays live without the pane.
 */
export function useUncommittedFileCount({
  serverId,
  cwd,
}: UseUncommittedFileCountOptions): number | null {
  const { status } = useCheckoutStatusQuery({ serverId, cwd });
  const diff = useCheckoutDiffQuery({
    serverId,
    cwd,
    mode: "uncommitted",
    enabled: status?.isGit === true,
  });
  if (diff.entries) {
    return diff.entries.length;
  }
  if (diff.isLoading || diff.payloadError || diff.diffTooLarge) {
    return null;
  }
  return diff.files.length;
}
