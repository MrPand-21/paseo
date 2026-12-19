import { parentExplorerPath } from "@/utils/explorer-paths";
import { joinExplorerPath } from "./plan";

/** The host refuses to write a file larger than this (`MAX_EDITABLE_FILE_BYTES` in the daemon). */
export const MAX_DROP_FILE_BYTES = 1024 * 1024;

/** The host requests a drop is built from. `DaemonClient` satisfies it. */
export interface ExplorerTransferClient {
  createFileEntry(input: {
    cwd: string;
    parentPath: string;
    name: string;
    kind: "file" | "directory";
  }): Promise<{ success: boolean; path: string | null; error: string | null }>;
  deleteFileEntry(input: {
    cwd: string;
    path: string;
  }): Promise<{ success: boolean; error: string | null }>;
  readFile(
    cwd: string,
    path: string,
    requestId?: string,
    maxBytes?: number,
  ): Promise<{ bytes: Uint8Array; modifiedAt: string; revision?: string }>;
  writeFile(input: {
    cwd: string;
    path: string;
    content: string;
    contentEncoding?: "utf-8" | "base64";
    expectedModifiedAt: string;
    expectedRevision?: string;
  }): Promise<{ status: "written" } | { status: "conflict" } | { status: "error"; error: string }>;
}

/** The requests a Plaion host adds. Each is sent only to a host that advertises it. */
export interface HostTransferClient {
  movePlaionFileEntry(input: {
    cwd: string;
    path: string;
    destinationDirectory: string;
  }): Promise<{ success: boolean; path: string | null; error: string | null }>;
  uploadFile(input: {
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<{ file: { id: string } | null; error: string | null }>;
  importPlaionUploadedFile(input: {
    cwd: string;
    directory: string;
    name: string;
    uploadId: string;
  }): Promise<{ success: boolean; path: string | null; error: string | null }>;
}

export type ExplorerTransferResult =
  | { status: "ok"; path: string }
  | { status: "too-large" }
  /** The file was edited while it was being moved, so it stays where it was. */
  | { status: "source-changed" }
  /** `error` is the host's own message, when it gave one. */
  | { status: "error"; error: string | null };

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * Writes `bytes` to a new file `name` in `directory`. The host creates the file exclusively, so
 * an entry that already has the name is left as it is and the result is its error.
 */
export async function writeNewExplorerFile(
  client: ExplorerTransferClient,
  input: { cwd: string; directory: string; name: string; bytes: Uint8Array },
): Promise<ExplorerTransferResult> {
  const { cwd, directory, name, bytes } = input;
  if (bytes.byteLength > MAX_DROP_FILE_BYTES) {
    return { status: "too-large" };
  }
  try {
    const created = await client.createFileEntry({
      cwd,
      parentPath: directory,
      name,
      kind: "file",
    });
    if (!created.success || !created.path) {
      return { status: "error", error: created.error };
    }
    if (bytes.byteLength === 0) {
      return { status: "ok", path: created.path };
    }
    // The host writes only over the version the caller names, so read the new file's first.
    const placeholder = await client.readFile(cwd, created.path);
    const written = await client.writeFile({
      cwd,
      path: created.path,
      content: bytesToBase64(bytes),
      contentEncoding: "base64",
      expectedModifiedAt: placeholder.modifiedAt,
      expectedRevision: placeholder.revision,
    });
    if (written.status === "written") {
      return { status: "ok", path: created.path };
    }
    if (written.status === "error") {
      // Nothing was written, so the file is still the empty one created above.
      await client.deleteFileEntry({ cwd, path: created.path });
      return { status: "error", error: written.error };
    }
    // A conflict means something else wrote the new file first. It is theirs now: leave it.
    return { status: "error", error: null };
  } catch (cause) {
    return { status: "error", error: errorMessage(cause) };
  }
}

/**
 * Moves the file at `path` into `directory`, keeping its name.
 *
 * The host can rename an entry only inside its folder, so this copies the bytes to a new file and
 * then deletes the original. The original is deleted only after the copy reads back identical and
 * the original still reads as it did at the start. The copy is a plain file with default
 * permissions: an executable bit or a symlink does not survive the move.
 */
export async function moveExplorerFile(
  client: ExplorerTransferClient,
  input: { cwd: string; path: string; directory: string },
): Promise<ExplorerTransferResult> {
  const { cwd, path, directory } = input;
  if (parentExplorerPath(path) === directory) {
    return { status: "ok", path };
  }
  try {
    const source = await client.readFile(cwd, path, undefined, MAX_DROP_FILE_BYTES);
    const written = await writeNewExplorerFile(client, {
      cwd,
      directory,
      name: fileName(path),
      bytes: source.bytes,
    });
    if (written.status !== "ok") {
      return written;
    }
    const [copy, current] = await Promise.all([
      client.readFile(cwd, written.path),
      client.readFile(cwd, path),
    ]);
    if (!bytesEqual(copy.bytes, source.bytes)) {
      // Something else has written the copy since. Both files stay.
      return { status: "error", error: null };
    }
    if (current.revision !== source.revision || !bytesEqual(current.bytes, source.bytes)) {
      // The copy is exactly what was written here, and it is stale now. Take it back.
      await client.deleteFileEntry({ cwd, path: written.path });
      return { status: "source-changed" };
    }
    const deleted = await client.deleteFileEntry({ cwd, path });
    if (!deleted.success) {
      await client.deleteFileEntry({ cwd, path: written.path });
      return { status: "error", error: deleted.error };
    }
    return { status: "ok", path: written.path };
  } catch (cause) {
    return { status: "error", error: errorMessage(cause) };
  }
}

function hostResult(response: {
  success: boolean;
  path: string | null;
  error: string | null;
}): ExplorerTransferResult {
  return response.success && response.path
    ? { status: "ok", path: response.path }
    : { status: "error", error: response.error };
}

/**
 * Moves the file or folder at `path` into `directory` with the host's own move request. The host
 * renames the entry, so its size, permissions, links, and a folder's contents stay as they were.
 */
export async function moveExplorerEntryOnHost(
  client: Pick<HostTransferClient, "movePlaionFileEntry">,
  input: { cwd: string; path: string; directory: string },
): Promise<ExplorerTransferResult> {
  try {
    return hostResult(
      await client.movePlaionFileEntry({
        cwd: input.cwd,
        path: input.path,
        destinationDirectory: input.directory,
      }),
    );
  } catch (cause) {
    return { status: "error", error: errorMessage(cause) };
  }
}

/** A file dragged in from outside the app. `readBytes` is called at most once. */
export interface DroppedFile {
  name: string;
  size: number;
  mimeType: string;
  readBytes(): Promise<Uint8Array>;
}

/**
 * Writes a dropped file to `name` in `directory`. A file within the write limit goes through the
 * write request every host has. A larger one is uploaded and then placed by the host, which only
 * a host that advertises `server_info.features.plaionFileImport` (`hostImports`) can do.
 */
export async function writeDroppedFile(
  client: ExplorerTransferClient &
    Pick<HostTransferClient, "uploadFile" | "importPlaionUploadedFile">,
  input: { cwd: string; directory: string; file: DroppedFile; hostImports: boolean },
): Promise<ExplorerTransferResult> {
  const { cwd, directory, file, hostImports } = input;
  try {
    if (file.size <= MAX_DROP_FILE_BYTES) {
      const bytes = await file.readBytes();
      return await writeNewExplorerFile(client, { cwd, directory, name: file.name, bytes });
    }
    if (!hostImports) {
      return { status: "too-large" };
    }
    const upload = await client.uploadFile({
      fileName: file.name,
      mimeType: file.mimeType || "application/octet-stream",
      bytes: await file.readBytes(),
    });
    if (!upload.file) {
      return { status: "error", error: upload.error };
    }
    return hostResult(
      await client.importPlaionUploadedFile({
        cwd,
        directory,
        name: file.name,
        uploadId: upload.file.id,
      }),
    );
  } catch (cause) {
    return { status: "error", error: errorMessage(cause) };
  }
}

/** One file or folder of a dropped folder. `relativePath` is from the folder the drop landed on. */
export type FolderCopyStep =
  | { relativePath: string; kind: "directory" }
  | { relativePath: string; kind: "file"; file: DroppedFile };

export type FolderCopyResult =
  /** The folder's own name was refused, so nothing was created. */
  | { status: "refused"; error: string | null }
  /** `tooLarge` are the files the host cannot take; everything else was copied. */
  | { status: "ok"; path: string; tooLarge: string[] }
  /**
   * A step failed and the copy stopped there. What was written before it stays. `notCopied` counts
   * the failed step and every step after it.
   */
  | {
      status: "stopped";
      path: string;
      tooLarge: string[];
      failedPath: string;
      error: string | null;
      notCopied: number;
    };

/**
 * Recreates a dropped folder under `directory`. `steps` come parent first, with the folder itself
 * as the first one. The host creates every entry exclusively, so a folder whose name is taken is
 * refused at the first step and nothing is merged or overwritten.
 */
export async function copyDroppedFolder(
  client: ExplorerTransferClient &
    Pick<HostTransferClient, "uploadFile" | "importPlaionUploadedFile">,
  input: {
    cwd: string;
    directory: string;
    steps: readonly FolderCopyStep[];
    hostImports: boolean;
    onStep?: (done: number) => void;
  },
): Promise<FolderCopyResult> {
  const { cwd, directory, steps, hostImports, onStep } = input;
  const tooLarge: string[] = [];
  let rootPath: string | null = null;
  for (const [index, step] of steps.entries()) {
    const parent = parentExplorerPath(step.relativePath);
    const parentPath = parent === "." ? directory : joinExplorerPath(directory, parent);
    let result: ExplorerTransferResult;
    if (step.kind === "file") {
      result = await writeDroppedFile(client, {
        cwd,
        directory: parentPath,
        file: step.file,
        hostImports,
      });
    } else {
      try {
        result = hostResult(
          await client.createFileEntry({
            cwd,
            parentPath,
            name: fileName(step.relativePath),
            kind: "directory",
          }),
        );
      } catch (cause) {
        result = { status: "error", error: errorMessage(cause) };
      }
    }
    if (result.status === "too-large") {
      tooLarge.push(step.relativePath);
    } else if (result.status !== "ok") {
      const error = result.status === "error" ? result.error : null;
      if (rootPath === null) {
        return { status: "refused", error };
      }
      return {
        status: "stopped",
        path: rootPath,
        tooLarge,
        failedPath: step.relativePath,
        error,
        notCopied: steps.length - index,
      };
    } else {
      rootPath ??= result.path;
    }
    onStep?.(index + 1);
  }
  if (rootPath === null) {
    return { status: "refused", error: null };
  }
  return { status: "ok", path: rootPath, tooLarge };
}
