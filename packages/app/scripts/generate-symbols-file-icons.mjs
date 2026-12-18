// Regenerate the file and folder icon table from a checkout of
// https://github.com/miguelsolorio/vscode-symbols (see docs/file-icons.md):
//   npm run generate:symbols-file-icons --workspace=@getpaseo/app -- /path/to/vscode-symbols
//
// The checkout is data. This reads its manifest, SVGs, LICENSE and package.json version and runs
// nothing from it.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * An icon above this is dropped and its mappings fall through to the next match. Six icons
 * (bundler and docs-tool logos traced into hundreds of paths) are 40% of the theme's bytes and
 * are reached by a handful of config file names.
 */
const MAX_ICON_BYTES = 32 * 1024;

/**
 * VS Code resolves an icon by language when no name or extension matches. We have no language
 * detection, so the manifest's `languageIds` are applied through the extensions and file names
 * VS Code associates with each language by default.
 */
const LANGUAGE_EXTENSIONS = {
  awk: ["awk"],
  bat: ["bat", "cmd"],
  c: ["c"],
  clojure: ["clj", "cljs", "cljc", "cljx", "edn"],
  coffeescript: ["coffee", "cson", "iced"],
  cpp: ["cpp", "cc", "cxx", "hpp", "hh", "hxx"],
  crystal: ["cr"],
  csharp: ["cs", "csx"],
  css: ["css"],
  csv: ["csv"],
  dart: ["dart"],
  dockerfile: ["dockerfile", "containerfile"],
  elixir: ["ex", "exs"],
  erlang: ["erl", "hrl"],
  fsharp: ["fs", "fsi", "fsx"],
  gdresource: ["tres"],
  gdscene: ["tscn"],
  gdscript: ["gd"],
  gdshader: ["gdshader"],
  gherkin: ["feature"],
  go: ["go"],
  graphql: ["graphql", "gql"],
  haml: ["haml"],
  handlebars: ["hbs", "handlebars"],
  haskell: ["hs", "lhs"],
  hlsl: ["hlsl"],
  html: ["html", "htm", "xhtml"],
  ignore: ["gitignore", "npmignore", "ignore"],
  java: ["java"],
  javascript: ["js", "mjs", "cjs"],
  javascriptreact: ["jsx"],
  jinja: ["jinja", "jinja2", "j2"],
  json: ["json", "jsonc", "webmanifest"],
  julia: ["jl"],
  juliamarkdown: ["jmd"],
  jupyter: ["ipynb"],
  latex: ["tex", "ltx"],
  less: ["less"],
  lua: ["lua"],
  makefile: ["mk", "mak"],
  markdown: ["md", "markdown", "mdown", "mkd"],
  mdx: ["mdx"],
  nix: ["nix"],
  nunjucks: ["njk"],
  "objective-c": ["m"],
  "objective-cpp": ["mm"],
  pdf: ["pdf"],
  perl: ["pl", "pm", "pod"],
  php: ["php", "phtml"],
  plaintext: ["txt"],
  postcss: ["pcss", "postcss"],
  powershell: ["ps1", "psm1", "psd1"],
  properties: ["properties", "ini", "cfg", "conf"],
  pug: ["pug", "jade"],
  python: ["py", "pyw", "pyi"],
  r: ["r"],
  razor: ["cshtml", "razor"],
  rescript: ["res"],
  "rescript-interface": ["resi"],
  ruby: ["rb", "gemspec", "rake", "ru"],
  rust: ["rs"],
  sass: ["sass"],
  scala: ["scala", "sc"],
  scss: ["scss"],
  shellscript: ["sh", "bash", "zsh", "ksh", "csh"],
  slint: ["slint"],
  sql: ["sql"],
  styl: ["styl"],
  svelte: ["svelte"],
  svg: ["svg"],
  swift: ["swift"],
  terraform: ["tf", "tfvars"],
  tsv: ["tsv"],
  twig: ["twig"],
  typescript: ["ts", "mts", "cts"],
  typescriptreact: ["tsx"],
  typst: ["typ"],
  vb: ["vb", "vbs", "bas"],
  vue: ["vue"],
  xml: ["xml", "xsd"],
  xsl: ["xsl", "xslt"],
  yaml: ["yml", "yaml"],
};

const LANGUAGE_FILE_NAMES = {
  dockerfile: ["dockerfile", "containerfile"],
  makefile: ["makefile", "gnumakefile"],
};

const UNSAFE_SVG_PATTERNS = [
  /<script/i,
  /<foreignObject/i,
  /\son[a-z]+\s*=/i,
  /href\s*=\s*["'](?!#|data:image\/)/i,
  /url\(\s*["']?(?!#)/i,
];

const checkout = process.argv[2];
if (!checkout) {
  throw new Error("Usage: generate-symbols-file-icons.mjs <path to a vscode-symbols checkout>");
}

const componentsDir = new URL("../src/components/", import.meta.url);
const manifest = JSON.parse(
  readFileSync(path.join(checkout, "src/symbol-icon-theme.json"), "utf8"),
);
const { version } = JSON.parse(readFileSync(path.join(checkout, "package.json"), "utf8"));

function inlineStyleClasses(svg) {
  const classStyles = new Map();
  const withoutStyle = svg.replace(/<style[^>]*>([\s\S]*?)<\/style>/g, (_, css) => {
    for (const [, className, body] of css.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) {
      const attributes = body
        .split(";")
        .map((declaration) => declaration.split(":").map((part) => part.trim()))
        .filter(([property, value]) => property && value)
        .map(([property, value]) => `${property}="${value}"`);
      classStyles.set(className, attributes.join(" "));
    }
    return "";
  });
  return withoutStyle.replace(/class="([\w-]+)"/g, (whole, className) => {
    return classStyles.get(className) ?? whole;
  });
}

/** Inline SVGs share one document on web, so an unprefixed `id="a"` resolves to another icon's. */
function prefixIds(svg, iconName) {
  return svg
    .replace(/\bid="([^"]+)"/g, `id="${iconName}-$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${iconName}-$1)`)
    .replace(/href="#([^"]+)"/g, `href="#${iconName}-$1"`);
}

function cleanSvg(source, iconName) {
  for (const pattern of UNSAFE_SVG_PATTERNS) {
    if (pattern.test(source)) {
      throw new Error(`Refusing ${iconName}: SVG matches ${pattern}`);
    }
  }
  const stripped = source
    .replace(/<\?xml[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<sodipodi:namedview[\s\S]*?(?:\/>|<\/sodipodi:namedview>)/g, "")
    .replace(/\s(?:xmlns:)?(?:sodipodi|inkscape)(?::[\w-]+)?="[^"]*"/g, "");
  return prefixIds(inlineStyleClasses(stripped), iconName)
    .replace(/\s+/g, " ")
    .replace(/> </g, "><")
    .trim();
}

function lowerCaseKeys(mapping) {
  return Object.fromEntries(
    Object.entries(mapping).map(([key, icon]) => [key.toLowerCase(), icon]),
  );
}

function withLanguageFallbacks(mapping, languageKeys) {
  const merged = { ...mapping };
  for (const [languageId, keys] of Object.entries(languageKeys)) {
    const icon = manifest.languageIds[languageId];
    if (!icon) continue;
    for (const key of keys) merged[key] ??= icon;
  }
  return merged;
}

const fileNames = withLanguageFallbacks(lowerCaseKeys(manifest.fileNames), LANGUAGE_FILE_NAMES);
const fileExtensions = withLanguageFallbacks(
  lowerCaseKeys(manifest.fileExtensions),
  LANGUAGE_EXTENSIONS,
);
const folderNames = lowerCaseKeys(manifest.folderNames);

const referenced = new Set([
  manifest.file,
  manifest.folder,
  ...Object.values(fileNames),
  ...Object.values(fileExtensions),
  ...Object.values(folderNames),
]);

const icons = {};
const dropped = [];
for (const iconName of [...referenced].sort()) {
  const definition = manifest.iconDefinitions[iconName];
  if (!definition) throw new Error(`Manifest maps to undefined icon "${iconName}"`);
  const iconPath = path.resolve(checkout, "src", definition.iconPath);
  if (!iconPath.startsWith(path.resolve(checkout, "src/icons") + path.sep)) {
    throw new Error(`Icon path escapes the checkout: ${definition.iconPath}`);
  }
  const svg = cleanSvg(readFileSync(iconPath, "utf8"), iconName);
  if (svg.length > MAX_ICON_BYTES) {
    dropped.push(iconName);
    continue;
  }
  icons[iconName] = svg;
}

for (const required of [manifest.file, manifest.folder]) {
  if (!icons[required]) throw new Error(`Default icon "${required}" is missing or over the cap`);
}

function withoutDropped(mapping) {
  const kept = Object.entries(mapping).filter(([, icon]) => icons[icon]);
  return Object.fromEntries(kept.sort(([a], [b]) => a.localeCompare(b)));
}

function exportConst(name, value) {
  return `export const ${name}: Record<string, string> = ${JSON.stringify(value, null, 2)};\n`;
}

/** Template literals keep the SVGs' double quotes unescaped, which is 7% of the table. */
function exportIcons(name, svgByIcon) {
  const lines = Object.entries(svgByIcon).map(([iconName, svg]) => {
    const escaped = svg.replace(/[\\`]|\$\{/g, "\\$&");
    return `  ${JSON.stringify(iconName)}: \`${escaped}\`,`;
  });
  return `export const ${name}: Record<string, string> = {\n${lines.join("\n")}\n};\n`;
}

const output = `// Generated by scripts/generate-symbols-file-icons.mjs from vscode-symbols ${version}. Do not edit.
// Icons © Miguel Solorio, MIT — see symbols-file-icons.LICENSE.

export const SYMBOLS_DEFAULT_FILE_ICON = ${JSON.stringify(manifest.file)};
export const SYMBOLS_DEFAULT_FOLDER_ICON = ${JSON.stringify(manifest.folder)};

${exportConst("SYMBOLS_FILE_NAMES", withoutDropped(fileNames))}
${exportConst("SYMBOLS_FILE_EXTENSIONS", withoutDropped(fileExtensions))}
${exportConst("SYMBOLS_FOLDER_NAMES", withoutDropped(folderNames))}
${exportIcons("SYMBOLS_ICONS", icons)}`;

writeFileSync(new URL("symbols-file-icons.gen.ts", componentsDir), output);
copyFileSync(path.join(checkout, "LICENSE"), new URL("symbols-file-icons.LICENSE", componentsDir));

console.log(
  `Wrote ${Object.keys(icons).length} icons from vscode-symbols ${version}, ${output.length} bytes.`,
);
if (dropped.length > 0) {
  console.log(`Dropped ${dropped.length} over ${MAX_ICON_BYTES} bytes: ${dropped.join(", ")}`);
}
