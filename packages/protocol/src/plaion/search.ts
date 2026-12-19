import { z } from "zod";

/** `server_info.features` flag that advertises `plaion.search.request`. */
export const PlaionSearchFeatureFlags = {
  plaionSearch: z.boolean().optional(),
};

export const PLAION_SEARCH_MAX_MATCHES = 2000;

/**
 * Searches the text files of a workspace. A request with the same `searchId` as one still
 * running supersedes it, so a client that retypes its query leaves one search per input.
 */
export const PlaionSearchRequestSchema = z.object({
  type: z.literal("plaion.search.request"),
  cwd: z.string(),
  query: z.string(),
  caseSensitive: z.boolean(),
  wholeWord: z.boolean(),
  regex: z.boolean(),
  /** Limits the search to this one file, relative to `cwd`. */
  path: z.string().optional(),
  searchId: z.string(),
  requestId: z.string(),
});

export const PlaionSearchMatchSchema = z.object({
  /** Relative to `cwd`, with `/` separators. */
  path: z.string(),
  line: z.number().int().positive(),
  /** The matched line, cut to a window around its first hit when it is long. */
  text: z.string(),
  /** `[start, end)` offsets into `text`. */
  ranges: z.array(z.tuple([z.number().int(), z.number().int()])),
});

export const PlaionSearchResponseSchema = z.object({
  type: z.literal("plaion.search.response"),
  payload: z.object({
    requestId: z.string(),
    matches: z.array(PlaionSearchMatchSchema),
    fileCount: z.number().int(),
    /** True when more than `PLAION_SEARCH_MAX_MATCHES` lines matched. */
    truncated: z.boolean(),
    engine: z.enum(["rg", "git", "scan"]).nullable(),
    error: z
      .object({
        code: z.enum(["invalid_regex", "cancelled", "failed"]),
        message: z.string(),
      })
      .nullable(),
  }),
});

export type PlaionSearchRequest = z.infer<typeof PlaionSearchRequestSchema>;
export type PlaionSearchMatch = z.infer<typeof PlaionSearchMatchSchema>;
export type PlaionSearchResponsePayload = z.infer<typeof PlaionSearchResponseSchema>["payload"];
