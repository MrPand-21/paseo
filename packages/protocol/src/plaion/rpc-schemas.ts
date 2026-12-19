import { z } from "zod";

// Plaion fork RPCs. The `plaion` prefix keeps these names clear of anything upstream adds later.
// Gated on `server_info.features.plaionComposerSuggestion`.

export const PlaionComposerSuggestNextMessageRequestSchema = z.object({
  type: z.literal("plaion.composer.suggest_next_message.request"),
  agentId: z.string(),
  requestId: z.string(),
});

export const PlaionComposerSuggestNextMessageResponseSchema = z.object({
  type: z.literal("plaion.composer.suggest_next_message.response"),
  payload: z.object({
    requestId: z.string(),
    agentId: z.string(),
    /** The user's most likely next message, or null when no next step is obvious. */
    suggestion: z.string().nullable(),
    error: z.string().nullable(),
  }),
});
