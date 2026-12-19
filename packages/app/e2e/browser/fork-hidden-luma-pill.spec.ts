import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { buildAgentRoute } from "../support/helpers/mock-agent";
import { connectNewWorkspaceDaemonClient } from "../support/helpers/new-workspace";
import { approveClientPluginsInUi } from "../support/helpers/plugin-execution-approval";
import { pluginRequirements } from "../support/helpers/plugin-fixture";
import { seedWorkspace } from "../support/helpers/seed-client";

// The ID the Luma plugin's own manifest declares, which the daemon reports back as the plugin ID.
const LUMA_ID = "paseo-luma";
const OTHER_ID = "other-pill-e2e";

function pluginSource(name: string, workspaceId: string, agentId: string): string {
  return `export default function contribute(client) {
  const workspaceId = ${JSON.stringify(workspaceId)};
  const behavior = { kind: "action", onPress() {} };
  const pill = client.addComposerPill({
    id: "luma",
    workspaceId,
    agentId: ${JSON.stringify(agentId)},
    button: { title: "${name} pill", icon: "Sparkles", label: "${name}", behavior },
  });
  const header = client.addHeaderButton({
    id: "header",
    workspaceId,
    button: { title: "${name} header", icon: "Sun", label: "${name} header", behavior },
  });
  return () => {
    pill.remove();
    header.remove();
  };
}
`;
}

test("the Luma plugin's composer pill is hidden while its header button and other pills stay", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const workspace = await seedWorkspace({ repoPrefix: "hidden-luma-pill-" });
  const agent = await workspace.client.createAgent({
    provider: "mock",
    cwd: workspace.repoPath,
    workspaceId: workspace.workspaceId,
    title: "Hidden Luma pill",
    model: "e2e-fast-stream",
    modeId: "load-test",
  });
  const client = await connectNewWorkspaceDaemonClient({ ownProjects: false });
  const config = await client.getDaemonConfig();
  const directories: string[] = [];
  try {
    await client.patchDaemonConfig({ pluginsEnabled: true });
    for (const [id, name] of [
      [LUMA_ID, "Luma"],
      [OTHER_ID, "Other"],
    ]) {
      const directory = await mkdtemp(path.join(tmpdir(), `paseo-${id}-`));
      directories.push(directory);
      await writeFile(
        path.join(directory, "paseo-plugin.json"),
        JSON.stringify({ id, requirements: pluginRequirements }),
      );
      await writeFile(
        path.join(directory, "index.client.tsx"),
        pluginSource(name, workspace.workspaceId, agent.id),
      );
      const installed = await client.installDirectoryPlugin(directory);
      expect(installed.id).toBe(id);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAppShell(page);
    await approveClientPluginsInUi(page, [LUMA_ID, OTHER_ID]);
    await page.goto(buildAgentRoute(workspace.workspaceId, agent.id));

    await expect(page.getByRole("button", { name: "Other pill", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Other header", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Luma header", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Luma pill", exact: true })).toHaveCount(0);

    const directory = process.env.PASEO_QA_SCREENSHOT_DIR;
    if (directory) {
      await page.screenshot({ path: path.join(directory, "luma-pill-hidden-light.png") });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.screenshot({ path: path.join(directory, "luma-pill-hidden-dark.png") });
    }
  } finally {
    await client.removePlugin(LUMA_ID).catch(() => undefined);
    await client.removePlugin(OTHER_ID).catch(() => undefined);
    await client.patchDaemonConfig({ pluginsEnabled: config.config.pluginsEnabled });
    await client.close();
    await Promise.all(directories.map((entry) => rm(entry, { recursive: true, force: true })));
    await workspace.cleanup();
  }
});
