import { useSyncExternalStore } from "react";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import {
  createConnectionsModel,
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
