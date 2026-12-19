import { z } from "zod";

/** `server_info.features` flags that advertise the requests in this file. */
export const PlaionFileFeatureFlags = {
  plaionFileMove: z.boolean().optional(),
  plaionFileImport: z.boolean().optional(),
};

/** Moves a file or a folder into another folder of the same workspace, keeping its name. */
export const PlaionFileEntryMoveRequestSchema = z.object({
  type: z.literal("plaion.fs.entry.move.request"),
  cwd: z.string(),
  path: z.string(),
  destinationDirectory: z.string(),
  requestId: z.string(),
});

export const PlaionFileEntryMoveResponseSchema = z.object({
  type: z.literal("plaion.fs.entry.move.response"),
  payload: z.object({
    path: z.string().nullable(),
    success: z.boolean(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

/**
 * Places a file sent with `file.upload.request` at `name` in a workspace folder. `uploadId` is
 * the `id` of that upload's response. The upload is consumed whether or not the import succeeds.
 */
export const PlaionFileEntryImportRequestSchema = z.object({
  type: z.literal("plaion.fs.entry.import.request"),
  cwd: z.string(),
  directory: z.string(),
  name: z.string(),
  uploadId: z.string(),
  requestId: z.string(),
});

export const PlaionFileEntryImportResponseSchema = z.object({
  type: z.literal("plaion.fs.entry.import.response"),
  payload: z.object({
    path: z.string().nullable(),
    success: z.boolean(),
    error: z.string().nullable(),
    requestId: z.string(),
  }),
});

export type PlaionFileEntryMoveRequest = z.infer<typeof PlaionFileEntryMoveRequestSchema>;
export type PlaionFileEntryImportRequest = z.infer<typeof PlaionFileEntryImportRequestSchema>;
