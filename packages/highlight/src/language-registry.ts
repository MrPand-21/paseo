/** Returns `create()`'s result, calling it on the first request only. */
export function once<T>(create: () => T): () => T {
  let made = false;
  let value: T;
  return () => {
    if (!made) {
      value = create();
      made = true;
    }
    return value;
  };
}

export interface LanguageTable<T> {
  /** Extensions without the dot, lowercase. */
  byExtension: Record<string, () => T>;
  /** Basenames matched case-sensitively and in full. */
  byFilename: Record<string, () => T>;
  /** Basenames matched in full, ignoring case. Keys are lowercase. */
  byFilenameIgnoringCase: Record<string, () => T>;
  /** Basename prefixes tried after extensions, so `.env.` matches `.env.local`. */
  byFilenamePrefix?: Record<string, () => T>;
  /** The language of a file with no extension that nothing else matched. */
  fallback?: () => T;
}

export interface LanguageRegistry<T> {
  /** The language of `filename`, built on first request, or null when none matches. */
  find(filename: string): T | null;
  /** Whether a language matches `filename`. Builds nothing. */
  supports(filename: string): boolean;
  extensions(): string[];
}

/**
 * Maps file names to languages. Each entry is a thunk, so a language costs nothing until a file of
 * that language is looked up. Thunks shared by several entries should be wrapped in `once` so they
 * yield one instance.
 */
export function createLanguageRegistry<T>(table: LanguageTable<T>): LanguageRegistry<T> {
  const byExtension = new Map(Object.entries(table.byExtension));
  const byFilename = new Map(Object.entries(table.byFilename));
  const byFilenameIgnoringCase = new Map(Object.entries(table.byFilenameIgnoringCase));
  const byFilenamePrefix = Object.entries(table.byFilenamePrefix ?? {});

  function lookup(filename: string): (() => T) | null {
    const basename = filename.slice(
      Math.max(filename.lastIndexOf("/"), filename.lastIndexOf("\\")) + 1,
    );
    const byName = byFilenameIgnoringCase.get(basename.toLowerCase()) ?? byFilename.get(basename);
    if (byName) return byName;

    const dot = basename.lastIndexOf(".");
    // Callers also pass bare language keys for code fences.
    const extension =
      dot === -1 && basename !== filename ? "" : basename.slice(dot + 1).toLowerCase();
    const byExt = extension ? byExtension.get(extension) : undefined;
    if (byExt) return byExt;
    const prefixed = byFilenamePrefix.find(([prefix]) => basename.startsWith(prefix));
    if (prefixed) return prefixed[1];
    return dot <= 0 ? (table.fallback ?? null) : null;
  }

  return {
    find: (filename) => lookup(filename)?.() ?? null,
    supports: (filename) => lookup(filename) !== null,
    extensions: () => [...byExtension.keys()],
  };
}
