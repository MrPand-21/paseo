export const HIDDEN_COMPOSER_PILL_PLUGIN_IDS: ReadonlySet<string> = new Set(["paseo-luma"]);

export function withoutHiddenComposerPills<T extends { installation: { id: string } }>(
  entries: readonly T[],
  hidden: ReadonlySet<string> = HIDDEN_COMPOSER_PILL_PLUGIN_IDS,
): T[] {
  return entries.filter((entry) => !hidden.has(entry.installation.id));
}
