import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const computerControlSettings = defineSettings({
  id: "computer-control",
  scope: "host",
  version: 1,
  schema: z.object({ enabled: z.boolean().default(true) }),
});

export const statusRpc = defineRpc({
  name: "computer-control.status",
  input: z.object({}),
  output: z.object({
    /** Only the packaged macOS app ships the programs that do the clicking. */
    supported: z.boolean(),
    key: z.enum(["environment", "file", "missing"]),
    accessibility: z.enum(["granted", "denied", "unknown"]),
  }),
});

/** The key goes in and never comes back out. */
export const saveKeyRpc = defineRpc({
  name: "computer-control.save-key",
  input: z.object({ apiKey: z.string().trim().min(20, "That does not look like an OpenAI key") }),
  output: z.object({}),
});

export const openAccessibilityRpc = defineRpc({
  name: "computer-control.open-accessibility",
  input: z.object({}),
  output: z.object({}),
});
