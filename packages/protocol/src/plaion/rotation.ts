import { z } from "zod";

/** `server_info.features` flag: the daemon moves an agent to another account at a usage limit. */
export const PlaionRotationFeatureFlags = {
  plaionProviderRotation: z.boolean().optional(),
};

/**
 * Why the daemon switched a chat to another provider by itself, or parked it until a usage reset.
 * A switch the user asked for has none. Both names are open strings so an older client still reads a cause added later, and shows
 * one it does not know as a plain usage limit.
 */
export const ProviderSwitchCauseSchema = z.object({
  /** Known: "usage_limit", and "usage_wait" on the line of an agent that waits for a reset. */
  kind: z.string(),
  /** The limit that was reached. Known: "five_hour", "weekly", "weekly_model", "unknown". */
  window: z.string().optional(),
  /** ISO time the limit on the account that was left resets. */
  resetsAt: z.string().optional(),
  /** The label of the account a waiting agent continues on. */
  account: z.string().optional(),
});

export type ProviderSwitchCause = z.infer<typeof ProviderSwitchCauseSchema>;

/** One usage window of a login as rotation reads it. Known kinds: "five_hour", "weekly", "weekly_model". */
export const PlaionRotationUsageWindowSchema = z.object({
  kind: z.string(),
  usedPercent: z.number(),
  resetsAt: z.string().optional(),
});

/** One login of a provider that has more than one, as account rotation sees it. */
export const PlaionRotationAccountSchema = z.object({
  provider: z.string(),
  /** The provider the login derives from; logins rotate only within one. */
  base: z.string(),
  label: z.string(),
  /** Never receives a rotated agent. */
  excluded: z.boolean(),
  /** `null` when the login's usage is unknown. */
  usage: z.array(PlaionRotationUsageWindowSchema).nullable(),
  /** Set while the login is kept out of rotation after a usage limit. */
  holdUntil: z.string().optional(),
  /** Set while agents wait for this login: how many, and when the first continues. */
  waiting: z.object({ agents: z.number().int().positive(), until: z.string() }).optional(),
});

const PlaionRotationStateShape = {
  requestId: z.string(),
  enabled: z.boolean(),
  accounts: z.array(PlaionRotationAccountSchema),
};

export const PlaionRotationGetRequestSchema = z.object({
  type: z.literal("plaion.rotation.get.request"),
  requestId: z.string(),
});

export const PlaionRotationGetResponseSchema = z.object({
  type: z.literal("plaion.rotation.get.response"),
  payload: z.object(PlaionRotationStateShape),
});

/** Changes what is given and leaves the rest: the switch for all rotation, or one login's exclusion. */
export const PlaionRotationSetRequestSchema = z.object({
  type: z.literal("plaion.rotation.set.request"),
  requestId: z.string(),
  enabled: z.boolean().optional(),
  account: z.object({ provider: z.string(), excluded: z.boolean() }).optional(),
});

export const PlaionRotationSetResponseSchema = z.object({
  type: z.literal("plaion.rotation.set.response"),
  payload: z.object({ ...PlaionRotationStateShape, error: z.string().nullable() }),
});

export type PlaionRotationUsageWindow = z.infer<typeof PlaionRotationUsageWindowSchema>;
export type PlaionRotationAccount = z.infer<typeof PlaionRotationAccountSchema>;
export type PlaionRotationGetRequest = z.infer<typeof PlaionRotationGetRequestSchema>;
export type PlaionRotationSetRequest = z.infer<typeof PlaionRotationSetRequestSchema>;
