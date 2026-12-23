import type { RpcOutput } from "@getpaseo/plugin";
import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  type SettingsInputHandle,
  SettingsSection,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { Text } from "react-native";
import {
  computerControlSettings,
  openAccessibilityRpc,
  type Provider,
  PROVIDER_NAME,
  saveKeyRpc,
  statusRpc,
} from "../shared/settings.js";

const STATUS_KEY = ["computer-control", "status"];
const STATUS_REFRESH_MS = 3_000;

const KEY_STATE = {
  environment: "set by the environment",
  file: "saved",
  missing: "not set",
};
const KEY_PLACEHOLDER: Record<Provider, string> = { openai: "sk-…", claude: "sk-ant-…" };
const ACCESS_LABEL = {
  granted: "Accessibility: allowed",
  denied: "Accessibility: not allowed yet, so Mac apps are off",
  unknown: "Accessibility: unknown",
};

function inUse(provider: Provider | null): string {
  if (!provider) return "Web and Mac tasks are off until you add one of the two keys.";
  const name = PROVIDER_NAME[provider];
  return `Web and Mac tasks use ${name} now: it gets the visible text of the page or app, and the use is billed to that key. With both keys set, OpenAI is used because it is faster.`;
}

function KeyRows({
  provider,
  state,
}: {
  provider: Provider;
  state: RpcOutput<typeof statusRpc>["keys"][Provider];
}) {
  const saveKey = useRpc(saveKeyRpc);
  const queries = useQueryClient();
  const field = useRef<SettingsInputHandle>(null);
  const [apiKey, setApiKey] = useState("");
  const saving = useMutation({
    mutationFn: saveKey,
    async onSuccess() {
      field.current?.replaceText("");
      setApiKey("");
      await queries.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });
  const save = useCallback(() => saving.mutate({ provider, apiKey }), [saving, provider, apiKey]);
  const name = PROVIDER_NAME[provider];
  return (
    <>
      <SettingsInput
        ref={field}
        label={`${name} API key: ${KEY_STATE[state]}`}
        placeholder={KEY_PLACEHOLDER[provider]}
        secureTextEntry
        onChangeText={setApiKey}
        disabled={saving.isPending}
        error={saving.error?.message}
      />
      <SettingsAction
        label={state === "missing" ? "Paste a key, then save it" : "Paste a new key to replace it"}
        actionLabel="Save key"
        disabled={saving.isPending || apiKey.trim() === ""}
        onPress={save}
      />
    </>
  );
}

export function ComputerControlSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(computerControlSettings);
  const readStatus = useRpc(statusRpc);
  const openAccessibility = useRpc(openAccessibilityRpc);

  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => readStatus({}),
    // Notices the permission while System Settings is open next to it.
    refetchInterval: STATUS_REFRESH_MS,
  });
  const opening = useMutation({ mutationFn: openAccessibility });

  const text = useMemo(
    () => ({ color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 13 }),
    [theme],
  );
  const toggle = useCallback(
    (enabled: boolean) => {
      if (settings.status === "ready") void settings.save({ enabled }, settings.revision);
    },
    [settings],
  );
  const open = useCallback(() => opening.mutate({}), [opening]);

  if (settings.status === "loading" || status.isPending) return <Text style={text}>Loading…</Text>;
  if (settings.status !== "ready" || status.isError) {
    const problem = settings.status === "ready" ? status.error?.message : settings.error;
    return <Text style={text}>{problem}</Text>;
  }
  if (!status.data.supported) {
    return <Text style={text}>Computer control works only on a Mac that runs the Plaion app.</Text>;
  }
  return (
    <SettingsSection title="Access and keys">
      <SettingsCard>
        <SettingsSwitch
          label="Let agents use websites and Mac apps"
          value={settings.values.enabled}
          disabled={settings.saving}
          onValueChange={toggle}
        />
        <SettingsAction
          label={ACCESS_LABEL[status.data.accessibility]}
          actionLabel="Open System Settings"
          onPress={open}
        />
      </SettingsCard>
      <SettingsCard>
        <KeyRows provider="openai" state={status.data.keys.openai} />
        <KeyRows provider="claude" state={status.data.keys.claude} />
      </SettingsCard>
      <Text style={text}>{inUse(status.data.provider)}</Text>
      <Text style={text}>
        Changes apply when a chat next starts or reopens. Web and Mac tasks are built to ask before
        they send, buy, delete or change settings. The single-step desktop tools do not ask.
      </Text>
    </SettingsSection>
  );
}
