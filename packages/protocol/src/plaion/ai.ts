import { z } from "zod";

/** `server_info.features` flags that advertise the requests in this file. */
export const PlaionAiFeatureFlags = {
  plaionCommitRecap: z.boolean().optional(),
};

/** Asks the daemon to word a commit message for the workspace's uncommitted changes. */
export const PlaionCommitRecapRequestSchema = z.object({
  type: z.literal("plaion.ai.commit_recap.request"),
  cwd: z.string(),
  requestId: z.string(),
});

export const PlaionCommitRecapResponseSchema = z.object({
  type: z.literal("plaion.ai.commit_recap.response"),
  payload: z.object({
    requestId: z.string(),
    /** A subject line, then a blank line and a body when the model wrote one. */
    message: z.string().nullable(),
    /** One line the app can show as is. */
    error: z.string().nullable(),
  }),
});

export type PlaionCommitRecapRequest = z.infer<typeof PlaionCommitRecapRequestSchema>;
