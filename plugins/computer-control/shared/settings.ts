import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const computerControlSettings = defineSettings({
  id: "computer-control",
  scope: "host",
  version: 1,
  schema: z.object({ enabled: z.boolean().default(true) }),
});

export const ProviderSchema = z.enum(["openai", "claude"]);
export type Provider = z.infer<typeof ProviderSchema>;
export const PROVIDER_NAME: Record<Provider, string> = { openai: "OpenAI", claude: "Claude" };

const KeyStateSchema = z.enum(["environment", "file", "missing"]);

export const statusRpc = defineRpc({
  name: "computer-control.status",
  input: z.object({}),
  output: z.object({
    /** Only the packaged macOS app ships the programs that do the clicking. */
    supported: z.boolean(),
    keys: z.object({ openai: KeyStateSchema, claude: KeyStateSchema }),
    /** Who picks the clicks right now; null while there is no key. */
    provider: ProviderSchema.nullable(),
    accessibility: z.enum(["granted", "denied", "unknown"]),
  }),
});

/** The key goes in and never comes back out. */
export const saveKeyRpc = defineRpc({
  name: "computer-control.save-key",
  input: z.object({
    provider: ProviderSchema,
    apiKey: z.string().trim().min(20, "That does not look like an API key"),
  }),
  output: z.object({}),
});

export const openAccessibilityRpc = defineRpc({
  name: "computer-control.open-accessibility",
  input: z.object({}),
  output: z.object({}),
});
