import { useSyncExternalStore } from "react";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import {
  createRotationModel,
  type RotationClient,
  type RotationModel,
  type RotationState,
} from "./model";

const models = new Map<string, RotationModel>();

/** The one rotation settings model for a host. It asks the host only while subscribed. */
export function rotationModelFor(serverId: string): RotationModel {
  let model = models.get(serverId);
  if (!model) {
    const runtime = getHostRuntimeStore();
    model = createRotationModel({
      getClient: (): RotationClient | null => runtime.getSnapshot(serverId)?.client ?? null,
      subscribe: (listener) => runtime.subscribe(serverId, listener),
    });
    models.set(serverId, model);
  }
  return model;
}

export function useRotation(model: RotationModel): RotationState {
  return useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
}
