import { chmod, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { Provider } from "../shared/settings.js";

/** The same file and the same order as Plaion's other AI features: environment, then `plaion.json`. */
export function plaionConfigFile(env: NodeJS.ProcessEnv = process.env): string {
  const home = env.PASEO_HOME ?? "~/.paseo";
  return path.join(home.replace(/^~(?=$|\/)/, homedir()), "plaion.json");
}

type PlaionConfig = Record<string, Record<string, unknown> | undefined>;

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

/** OpenAI first: its small model was the faster one in the same web tasks. */
const PROVIDERS: ReadonlyArray<{ provider: Provider; variable: string; entry: string }> = [
  { provider: "openai", variable: "OPENAI_API_KEY", entry: "openai" },
  { provider: "claude", variable: "ANTHROPIC_API_KEY", entry: "anthropic" },
];

export interface Key {
  provider: Provider;
  apiKey: string;
  source: "environment" | "file";
}

/** Every key there is, the one to use first. */
export async function readKeys(env: NodeJS.ProcessEnv = process.env): Promise<Key[]> {
  const config = await readConfig(plaionConfigFile(env)).catch((): PlaionConfig => ({}));
  return PROVIDERS.flatMap(({ provider, variable, entry }): Key[] => {
    const fromEnv = env[variable]?.trim();
    if (fromEnv) return [{ provider, apiKey: fromEnv, source: "environment" }];
    const saved = config[entry]?.apiKey;
    return typeof saved === "string" && saved.trim()
      ? [{ provider, apiKey: saved.trim(), source: "file" }]
      : [];
  });
}

export async function saveKey(
  provider: Provider,
  apiKey: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const file = plaionConfigFile(env);
  const config = await readConfig(file);
  const { entry } = PROVIDERS.find((one) => one.provider === provider)!;
  const next = { ...config, [entry]: { ...config[entry], apiKey } };
  const draft = `${file}.${process.pid}.tmp`;
  await writeFile(draft, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  await chmod(draft, 0o600);
  await rename(draft, file);
}
