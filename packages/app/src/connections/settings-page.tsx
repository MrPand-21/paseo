import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { PlaionConnection } from "@getpaseo/protocol/plaion/connections";
import { SettingsCard, SettingsRow } from "@/components/settings";
import { Alert as InlineAlert } from "@/components/ui/alert";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { connectionsModelFor, useConnections } from "./host";
import { connectionRowView, type ConnectionsModel } from "./model";

/** Settings → Connections for one host. */
export function ConnectionsSettings({
  serverId,
  model,
}: {
  serverId: string;
  model?: ConnectionsModel;
}) {
  const { t } = useTranslation();
  const state = useConnections(model ?? connectionsModelFor(serverId));

  if (state.host === "offline" || state.host === "unsupported") {
    return (
      <SettingsCard>
        <SettingsRow
          hint={t(state.host === "offline" ? "connections.unavailable" : "connections.unsupported")}
          testID="connections-unavailable"
        />
      </SettingsCard>
    );
  }
  if (state.connections.kind === "error") {
    return (
      <InlineAlert
        size="sm"
        variant="error"
        title={t("connections.loadFailed", { message: state.connections.message })}
      />
    );
  }
  if (state.connections.kind === "loading") {
    return (
      <View style={styles.loading} testID="connections-loading">
        <LoadingSpinner size="large" color={styles.spinnerColor.color} />
      </View>
    );
  }
  return (
    <SettingsCard testID="connections-list">
      {state.connections.value.map((connection) => (
        <ConnectionRow key={connection.id} connection={connection} />
      ))}
    </SettingsCard>
  );
}

function ConnectionRow({ connection }: { connection: PlaionConnection }) {
  const { t } = useTranslation();
  const view = connectionRowView(connection);
  return (
    <SettingsRow
      label={connection.label}
      hint={view.hint}
      hintStatus={view.hintStatus}
      testID={`connection-${connection.id}`}
    >
      <StatusBadge
        label={t(view.statusLabelKey)}
        variant={view.badge}
        testID={`connection-${connection.id}-status`}
      />
    </SettingsRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  loading: {
    paddingVertical: theme.spacing[8],
    alignItems: "center",
  },
  spinnerColor: {
    color: theme.colors.foregroundMuted,
  },
}));
