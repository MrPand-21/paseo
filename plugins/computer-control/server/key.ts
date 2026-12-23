import { chmod, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/** The same file and the same order as Plaion's other OpenAI features: environment, then `plaion.json`. */
export function plaionConfigFile(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.PASEO_HOME ?? "~/.paseo";
  return path.join(home.replace(/^~(?=$|\/)/, homedir()), "plaion.json");
}

type PlaionConfig = Record<string, unknown> & { openai?: Record<string, unknown> };

async function readConfig(file: string): Promise<PlaionConfig> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  return JSON.parse(raw) as PlaionConfig;
}

export async function readKey(
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ apiKey: string; source: "environment" | "file" } | null> {
  const fromEnv = env.OPENAI_API_KEY?.trim();
  if (fromEnv) return { apiKey: fromEnv, source: "environment" };
  const config = await readConfig(plaionConfigFile(env)).catch((): PlaionConfig => ({}));
  const apiKey = config.openai?.apiKey;
  return typeof apiKey === "string" && apiKey.trim()
    ? { apiKey: apiKey.trim(), source: "file" }
    : null;
}

export async function saveKey(apiKey: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const file = plaionConfigFile(env);
  const config = await readConfig(file);
  const next = { ...config, openai: { ...config.openai, apiKey } };
  const draft = `${file}.${process.pid}.tmp`;
  await writeFile(draft, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  await chmod(draft, 0o600);
  await rename(draft, file);
}
