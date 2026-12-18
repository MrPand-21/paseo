import {
  SYMBOLS_DEFAULT_FILE_ICON,
  SYMBOLS_DEFAULT_FOLDER_ICON,
  SYMBOLS_FILE_EXTENSIONS,
  SYMBOLS_FILE_NAMES,
  SYMBOLS_FOLDER_NAMES,
  SYMBOLS_ICONS,
} from "@/components/symbols-file-icons.gen";

// Maps, because a file called `constructor` must not find `Object.prototype.constructor`.
const icons = new Map(Object.entries(SYMBOLS_ICONS));
const fileNames = new Map(Object.entries(SYMBOLS_FILE_NAMES));
const fileExtensions = new Map(Object.entries(SYMBOLS_FILE_EXTENSIONS));
const folderNames = new Map(Object.entries(SYMBOLS_FOLDER_NAMES));

function requireIcon(iconName: string): string {
  const svg = icons.get(iconName);
  if (svg === undefined) throw new Error(`Symbols icon table has no "${iconName}"`);
  return svg;
}

/**
 * The way VS Code applies an icon theme: the whole name first, then every dotted suffix from the
 * longest down, so `a.test.ts` tries `test.ts` before `ts` and `.gitignore` tries `gitignore`.
 */
function fileIconName(fileName: string): string {
  const name = fileName.toLowerCase();
  const byName = fileNames.get(name);
  if (byName !== undefined) return byName;

  for (let dot = name.indexOf("."); dot !== -1; dot = name.indexOf(".", dot + 1)) {
    const byExtension = fileExtensions.get(name.slice(dot + 1));
    if (byExtension !== undefined) return byExtension;
  }
  return SYMBOLS_DEFAULT_FILE_ICON;
}

export function getFileIconSvg(fileName: string): string {
  return requireIcon(fileIconName(fileName));
}

export function getFolderIconSvg(folderName: string): string {
  return requireIcon(folderNames.get(folderName.toLowerCase()) ?? SYMBOLS_DEFAULT_FOLDER_ICON);
}
