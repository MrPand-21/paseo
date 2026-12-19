import { z } from "zod";

/** `server_info.features` flag: the daemon moves an agent to another account at a usage limit. */
export const PlaionRotationFeatureFlags = {
  plaionProviderRotation: z.boolean().optional(),
};

/**
 * Why the daemon switched a chat to another provider by itself. A switch the user asked for has
 * none. Both names are open strings so an older client still reads a cause added later, and shows
 * one it does not know as a plain usage limit.
 */
export const ProviderSwitchCauseSchema = z.object({
  /** Known: "usage_limit". */
  kind: z.string(),
  /** The limit that was reached. Known: "five_hour", "weekly", "weekly_model", "unknown". */
  window: z.string().optional(),
  /** ISO time the limit on the account that was left resets. */
  resetsAt: z.string().optional(),
});

export type ProviderSwitchCause = z.infer<typeof ProviderSwitchCauseSchema>;
