import type { PlaionSearchMatch } from "@getpaseo/protocol/plaion/search";

export interface SearchFileGroup {
  path: string;
  name: string;
  directory: string;
  matches: PlaionSearchMatch[];
}

export type SearchListRow =
  | { kind: "file"; key: string; group: SearchFileGroup }
  | { kind: "match"; key: string; match: PlaionSearchMatch };

/** Groups matches by file, files in path order and each file's matches in line order. */
export function groupSearchMatches(matches: readonly PlaionSearchMatch[]): SearchFileGroup[] {
  const byPath = new Map<string, SearchFileGroup>();
  for (const match of matches) {
    let group = byPath.get(match.path);
    if (!group) {
      const slash = match.path.lastIndexOf("/");
      group = {
        path: match.path,
        name: match.path.slice(slash + 1),
        directory: slash < 0 ? "" : match.path.slice(0, slash),
        matches: [],
      };
      byPath.set(match.path, group);
    }
    group.matches.push(match);
  }
  const groups = [...byPath.values()].sort((left, right) => left.path.localeCompare(right.path));
  for (const group of groups) {
    group.matches.sort((left, right) => left.line - right.line);
  }
  return groups;
}

export function flattenSearchGroups(groups: readonly SearchFileGroup[]): SearchListRow[] {
  return groups.flatMap((group) => [
    { kind: "file" as const, key: `file:${group.path}`, group },
    ...group.matches.map((match) => ({
      kind: "match" as const,
      key: `match:${match.path}:${match.line}`,
      match,
    })),
  ]);
}
