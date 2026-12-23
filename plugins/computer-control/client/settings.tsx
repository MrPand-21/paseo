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
  saveKeyRpc,
  statusRpc,
} from "../shared/settings.js";

const STATUS_KEY = ["computer-control", "status"];
const STATUS_REFRESH_MS = 3_000;

const KEY_LABEL = {
  environment: "OpenAI key: set by OPENAI_API_KEY",
  file: "OpenAI key: saved",
  missing: "OpenAI key: missing, so web and Mac tasks are off",
};
const ACCESS_LABEL = {
  granted: "Accessibility: allowed",
  denied: "Accessibility: not allowed yet, so Mac apps are off",
  unknown: "Accessibility: unknown",
};

export function ComputerControlSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(computerControlSettings);
  const readStatus = useRpc(statusRpc);
  const saveKey = useRpc(saveKeyRpc);
  const openAccessibility = useRpc(openAccessibilityRpc);
  const queries = useQueryClient();
  const field = useRef<SettingsInputHandle>(null);
  const [apiKey, setApiKey] = useState("");

  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => readStatus({}),
    // Notices the permission while System Settings is open next to it.
    refetchInterval: STATUS_REFRESH_MS,
  });
  const saving = useMutation({
    mutationFn: saveKey,
    async onSuccess() {
      field.current?.replaceText("");
      setApiKey("");
      await queries.invalidateQueries({ queryKey: STATUS_KEY });
    },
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
  const save = useCallback(() => saving.mutate({ apiKey }), [saving, apiKey]);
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
    <SettingsSection title="Computer control">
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
        <SettingsInput
          ref={field}
          label={KEY_LABEL[status.data.key]}
          placeholder="sk-…"
          secureTextEntry
          onChangeText={setApiKey}
          disabled={saving.isPending}
          error={saving.error?.message}
        />
        <SettingsAction
          label="Save a new key"
          actionLabel="Save key"
          disabled={saving.isPending || apiKey.trim() === ""}
          onPress={save}
        />
      </SettingsCard>
      <Text style={text}>
        Changes apply when a chat next starts or reopens. Web and Mac tasks send the visible text of
        the page or app to OpenAI and are billed to this key. They are built to ask before they
        send, buy, delete or change settings. The single-step desktop tools do not ask.
      </Text>
    </SettingsSection>
  );
}
