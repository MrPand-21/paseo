import { useCallback, useState, useSyncExternalStore } from "react";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import {
  createConnectionsModel,
  type ConnectionUpdate,
  type ConnectionsClient,
  type ConnectionsModel,
  type ConnectionsState,
} from "./model";

const models = new Map<string, ConnectionsModel>();

/** The one Connections model for a host. It asks the host only while subscribed. */
export function connectionsModelFor(serverId: string): ConnectionsModel {
  let model = models.get(serverId);
  if (!model) {
    const runtime = getHostRuntimeStore();
    model = createConnectionsModel({
      getClient: (): ConnectionsClient | null => runtime.getSnapshot(serverId)?.client ?? null,
      subscribe: (listener) => runtime.subscribe(serverId, listener),
    });
    models.set(serverId, model);
  }
  return model;
}

export function useConnections(model: ConnectionsModel): ConnectionsState {
  return useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
}

/** Runs one change at a time on a connection, and keeps what went wrong with the last one. */
export function useConnectionUpdate(connectionId: string, update: ConnectionsModel["update"]) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (input: Omit<ConnectionUpdate, "connectionId">) => {
      setBusy(true);
      setError(await update({ connectionId, ...input }));
      setBusy(false);
    },
    [connectionId, update],
  );
  return { run, busy, error };
}

export type RunConnectionUpdate = ReturnType<typeof useConnectionUpdate>["run"];
