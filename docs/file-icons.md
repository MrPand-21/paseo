# File Icons

File and folder icons come from Miguel Solorio's [Symbols](https://github.com/miguelsolorio/vscode-symbols) theme for VS Code (MIT). This is a fork change: upstream Paseo uses `material-icon-theme` through `material-file-icons.ts` and `file-icon-svg.ts`. Those two files are left in place, unimported and unmodified, so merges from upstream never conflict in them.

## How it works

- `packages/app/src/components/symbols-file-icons.gen.ts` — the generated table: every SVG the theme's manifest reaches, plus its file-name, extension and folder-name maps. Never edit it. `symbols-file-icons.LICENSE` beside it is the theme's licence notice.
- `packages/app/src/components/symbols-file-icons.ts` — `getFileIconSvg(fileName)` and `getFolderIconSvg(folderName)`.
- `packages/app/src/components/material-file-icon.tsx` — `<MaterialFileIcon fileName size />` and `<FolderIcon folderName size />`. Render through these rather than reaching for `SvgXml`. The component keeps its upstream name so upstream call sites merge cleanly.

## Matching

Matching follows VS Code's rules for an icon theme, case-insensitively:

1. The whole file name: `package.json`, `Dockerfile`, `tsconfig.json`.
2. Each dotted suffix, longest first: `total.test.ts` tries `test.ts`, then `ts`. A dotfile's name counts as a suffix, so `.gitignore` tries `gitignore`.
3. The theme's default file icon.

Folders match on the whole name (`src`, `docs`, `node_modules`, `.git`), then the default folder.

The theme has no expanded-folder icons, so a folder looks the same open and closed, as it does in VS Code. The chevron beside it carries that state.

## Colours

The icons render with the theme's own colours. Upstream desaturates Material icons (`ICON_CHROMA` in `file-icon-svg.ts`) because those are solid shapes at full chroma. Symbols icons are thin strokes in a muted palette, and at 65% chroma they read as grey at 16pt.

## Re-syncing the theme

Clone the theme somewhere outside the repo and point the generator at it:

```bash
git clone --depth 1 https://github.com/miguelsolorio/vscode-symbols /tmp/vscode-symbols
npm run generate:symbols-file-icons --workspace=@getpaseo/app -- /tmp/vscode-symbols
npx vitest run packages/app/src/components/symbols-file-icons.test.ts
```

The generator (`packages/app/scripts/generate-symbols-file-icons.mjs`) reads the checkout's manifest, SVGs, `LICENSE` and `package.json` version. It runs nothing from the checkout, and you should not either: no `npm install`, no scripts.

What it changes on the way in:

- **Size cap.** The table ships in the mobile bundle. An icon over `MAX_ICON_BYTES` (32 KB) is dropped and its mappings fall through to the next rule, so `rspack.config.ts` gets the TypeScript icon. The generator prints what it dropped.
- **Language ids.** The theme maps some icons only by VS Code language id (`php`, `vue`, `makefile`). The app has no language detection, so `LANGUAGE_EXTENSIONS` and `LANGUAGE_FILE_NAMES` in the generator apply those through each language's usual extensions and names. A name or extension the manifest lists itself always wins. Add a line there when a common extension shows the default icon.
- **Ids.** Every `id` is prefixed with the icon name. Inline SVGs on web share one document, and the theme reuses ids like `a` and `clip0` across icons.
- **Styles.** `<style>` class rules are inlined as attributes, because `react-native-svg` does not apply CSS.
- **Refusals.** An SVG with a script, `foreignObject`, event handler or external reference fails the run.
