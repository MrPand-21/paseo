import { z } from "zod";

/** `server_info.features` flags that advertise the requests in this file. */
export const PlaionConnectionsFeatureFlags = {
  plaionConnections: z.boolean().optional(),
};

export const PlaionConnectionTypeSchema = z.enum(["whatsapp"]);

export const PlaionConnectionStatusSchema = z.enum(["not_linked", "linking", "linked", "error"]);

/** One outside channel the host can link, such as a WhatsApp number. */
export const PlaionConnectionSchema = z.object({
  id: z.string(),
  type: PlaionConnectionTypeSchema,
  /** The channel's own name. The app shows it as is. */
  label: z.string(),
  status: PlaionConnectionStatusSchema,
  /** One line on the current status, such as the linked number or why linking failed. */
  detail: z.string().optional(),
  /** While linking: the code to scan, as an image data URL. */
  qr: z.string().optional(),
  /** Phone numbers, digits only, that may talk to the host's agents through this channel. */
  allowed: z.array(z.string()).optional(),
});

export const PlaionConnectionsListRequestSchema = z.object({
  type: z.literal("plaion.connections.list.request"),
  requestId: z.string(),
});

export const PlaionConnectionsListResponseSchema = z.object({
  type: z.literal("plaion.connections.list.response"),
  payload: z.object({
    requestId: z.string(),
    connections: z.array(PlaionConnectionSchema),
  }),
});

export const PlaionConnectionActionSchema = z.enum(["link", "unlink", "set_allowed"]);

export const PlaionConnectionsUpdateRequestSchema = z.object({
  type: z.literal("plaion.connections.update.request"),
  requestId: z.string(),
  connectionId: z.string(),
  action: PlaionConnectionActionSchema,
  /** The new list for `set_allowed`. */
  allowed: z.array(z.string()).optional(),
});

export const PlaionConnectionsUpdateResponseSchema = z.object({
  type: z.literal("plaion.connections.update.response"),
  payload: z.object({
    requestId: z.string(),
    connections: z.array(PlaionConnectionSchema),
    error: z.string().nullable(),
  }),
});

export type PlaionConnectionAction = z.infer<typeof PlaionConnectionActionSchema>;
export type PlaionConnectionsUpdateRequest = z.infer<typeof PlaionConnectionsUpdateRequestSchema>;
export type PlaionConnectionType = z.infer<typeof PlaionConnectionTypeSchema>;
export type PlaionConnectionStatus = z.infer<typeof PlaionConnectionStatusSchema>;
export type PlaionConnection = z.infer<typeof PlaionConnectionSchema>;
export type PlaionConnectionsListRequest = z.infer<typeof PlaionConnectionsListRequestSchema>;
