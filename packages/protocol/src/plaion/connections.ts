import { z } from "zod";

/** `server_info.features` flags that advertise the requests in this file. */
export const PlaionConnectionsFeatureFlags = {
  plaionConnections: z.boolean().optional(),
};

export const PlaionConnectionTypeSchema = z.enum(["whatsapp"]);

export const PlaionConnectionStatusSchema = z.enum(["not_linked", "linking", "linked", "error"]);

export const PlaionConnectionCountersSchema = z.object({
  messagesIn: z.number(),
  messagesOut: z.number(),
  /** Agents started from the channel. */
  agentsStarted: z.number(),
  /** Agent questions answered from the channel. */
  questionsAnswered: z.number(),
});

/** What a linked connection is doing. Times are ISO strings. */
export const PlaionConnectionStatsSchema = z.object({
  /** The linked number, digits only. */
  number: z.string().optional(),
  linkedSince: z.string().optional(),
  /** False while the host is reconnecting to the channel. */
  online: z.boolean(),
  lastInAt: z.string().optional(),
  lastOutAt: z.string().optional(),
  /** Counts since midnight on the host. */
  today: PlaionConnectionCountersSchema,
  total: PlaionConnectionCountersSchema,
});

/** The agent one chat talks to. */
export const PlaionConnectionPickedAgentSchema = z.object({
  /** The chat's number, digits only. Absent for the owner's chat with themselves. */
  number: z.string().optional(),
  /** Absent while the chat has picked no agent. */
  agentTitle: z.string().optional(),
});

export const PlaionConnectionActivityKindSchema = z.enum([
  "message_in",
  "sender_ignored",
  "question_answered",
  "agent_started",
  "reply_out",
  "summary_sent",
  "question_asked",
  "message_out",
]);

/** One thing that went through a connection. */
export const PlaionConnectionActivityEventSchema = z.object({
  at: z.string(),
  direction: z.enum(["in", "out"]),
  kind: PlaionConnectionActivityKindSchema,
  /** Kept only for the owner's own chat and for allowed numbers. */
  preview: z.string().optional(),
  agentTitle: z.string().optional(),
  /** How many events in a row this one stands for, when more than one. */
  count: z.number().optional(),
});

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
  /** Present once linked, on a host that keeps activity. */
  stats: PlaionConnectionStatsSchema.optional(),
  /** Minutes between summaries of other agents' work. 0 means off. */
  updatesMinutes: z.number().optional(),
  picked: z.array(PlaionConnectionPickedAgentSchema).optional(),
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

export const PlaionConnectionActionSchema = z.enum([
  "link",
  "unlink",
  "set_allowed",
  "set_updates",
]);

export const PlaionConnectionsUpdateRequestSchema = z.object({
  type: z.literal("plaion.connections.update.request"),
  requestId: z.string(),
  connectionId: z.string(),
  action: PlaionConnectionActionSchema,
  /** The new list for `set_allowed`. */
  allowed: z.array(z.string()).optional(),
  /** The new interval for `set_updates`. */
  updatesMinutes: z.number().optional(),
});

export const PlaionConnectionsUpdateResponseSchema = z.object({
  type: z.literal("plaion.connections.update.response"),
  payload: z.object({
    requestId: z.string(),
    connections: z.array(PlaionConnectionSchema),
    error: z.string().nullable(),
  }),
});

/** Send only to a host whose connection reports `stats`. */
export const PlaionConnectionsActivityRequestSchema = z.object({
  type: z.literal("plaion.connections.activity.request"),
  requestId: z.string(),
  connectionId: z.string(),
});

export const PlaionConnectionsActivityResponseSchema = z.object({
  type: z.literal("plaion.connections.activity.response"),
  payload: z.object({
    requestId: z.string(),
    /** Newest first. */
    events: z.array(PlaionConnectionActivityEventSchema),
    error: z.string().nullable(),
  }),
});

/** Send only to a host whose connection reports `stats`. */
export const PlaionConnectionsSendRequestSchema = z.object({
  type: z.literal("plaion.connections.send.request"),
  requestId: z.string(),
  connectionId: z.string(),
  text: z.string(),
  /** An allowed number, digits only. Absent sends to the owner's own chat. */
  to: z.string().optional(),
});

export const PlaionConnectionsSendResponseSchema = z.object({
  type: z.literal("plaion.connections.send.response"),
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
export type PlaionConnectionCounters = z.infer<typeof PlaionConnectionCountersSchema>;
export type PlaionConnectionStats = z.infer<typeof PlaionConnectionStatsSchema>;
export type PlaionConnectionPickedAgent = z.infer<typeof PlaionConnectionPickedAgentSchema>;
export type PlaionConnectionActivityKind = z.infer<typeof PlaionConnectionActivityKindSchema>;
export type PlaionConnectionActivityEvent = z.infer<typeof PlaionConnectionActivityEventSchema>;
export type PlaionConnectionsActivityRequest = z.infer<
  typeof PlaionConnectionsActivityRequestSchema
>;
export type PlaionConnectionsSendRequest = z.infer<typeof PlaionConnectionsSendRequestSchema>;
