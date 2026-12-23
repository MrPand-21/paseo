import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ComputerControlSettings } from "./client/settings.js";

export default function contribute(client: PluginClientContext) {
  return client.addSettingsScreen({
    id: "computer-control",
    title: "Computer control",
    icon: "MousePointerClick",
    Component: ComputerControlSettings,
  });
}
