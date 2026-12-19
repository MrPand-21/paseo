import { constants, promises as fs } from "node:fs";
import path from "node:path";
import type {
  PlaionFileEntryImportRequest,
  PlaionFileEntryMoveRequest,
} from "@getpaseo/protocol/plaion/files";
import { DAEMON_STATE_ACCESS_MESSAGE, type DaemonStateGuard } from "../daemon-state-guard.js";
import {
  normalizeRelativePath,
  resolveScopedPath,
  type ExplorerEntryMutationResult,
} from "../file-explorer/service.js";
import type { SessionInboundMessage, SessionOutboundMessage } from "../messages.js";
import { expandUserPath } from "../path-utils.js";

const UPLOAD_ID = /^upload_[0-9a-f-]{36}$/;

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

function isMissing(error: unknown): boolean {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP";
}

function failure(error: unknown): ExplorerEntryMutationResult {
  return { status: "error", error: error instanceof Error ? error.message : String(error) };
}

async function entryExists(entryPath: string): Promise<boolean> {
  try {
    await fs.lstat(entryPath);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

async function resolveDestinationDirectory(root: string, relativePath: string) {
  const directory = await resolveScopedPath({ root, relativePath });
  const stats = await fs.stat(directory.resolvedPath);
  return stats.isDirectory() ? directory : null;
}

function isWithin(candidate: string, ancestor: string): boolean {
  const relative = path.relative(ancestor, candidate);
  const isOutside =
    relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  return !isOutside;
}

/**
 * Moves the entry at `relativePath` into `destinationDirectory`, keeping its name. The move is
 * one rename of the path itself, so a symlink moves as a link and a folder moves with everything
 * in it. A rename across file systems is refused, not copied: a copy of a folder that fails
 * halfway would leave two partial trees.
 */
export async function movePlaionEntry(input: {
  root: string;
  relativePath: string;
  destinationDirectory: string;
}): Promise<ExplorerEntryMutationResult> {
  const { root } = input;
  try {
    const source = await resolveScopedPath({ root, relativePath: input.relativePath });
    const realRoot = await fs.realpath(expandUserPath(root));
    if (source.resolvedPath === realRoot) {
      return { status: "error", error: "Cannot move the workspace root" };
    }
    const sourceStats = await fs.lstat(source.requestedPath);
    const destination = await resolveDestinationDirectory(root, input.destinationDirectory);
    if (!destination) {
      return { status: "error", error: "Destination is not a folder" };
    }
    if (sourceStats.isDirectory() && isWithin(destination.resolvedPath, source.resolvedPath)) {
      return { status: "error", error: "Cannot move a folder into itself" };
    }
    const sourceParent = await fs.realpath(path.dirname(source.requestedPath));
    if (sourceParent === destination.resolvedPath) {
      return {
        status: "ok",
        path: normalizeRelativePath({ root, targetPath: source.requestedPath }),
      };
    }
    const name = path.basename(source.requestedPath);
    const targetPath = path.join(destination.requestedPath, name);
    if (await entryExists(targetPath)) {
      return { status: "error", error: `"${name}" already exists` };
    }
    await fs.rename(source.requestedPath, targetPath);
    return { status: "ok", path: normalizeRelativePath({ root, targetPath }) };
  } catch (error) {
    if (isMissing(error)) {
      return { status: "error", error: "File or folder no longer exists" };
    }
    if (errorCode(error) === "EXDEV") {
      return { status: "error", error: "Cannot move to a different file system" };
    }
    return failure(error);
  }
}

async function findUploadedFile(uploadDirectory: string): Promise<string | null> {
  const names = await fs.readdir(uploadDirectory).catch(() => []);
  if (names.length !== 1) return null;
  const filePath = path.join(uploadDirectory, names[0]);
  return (await fs.lstat(filePath)).isFile() ? filePath : null;
}

/**
 * Places the file of a finished upload at `name` in `directory`, then removes the upload. The
 * copy is exclusive, so an entry that already has the name is left as it is. It clones the
 * blocks where the file system can, and works across file systems where it cannot.
 */
export async function importPlaionUpload(input: {
  root: string;
  directory: string;
  name: string;
  uploadId: string;
  paseoHome: string;
}): Promise<ExplorerEntryMutationResult> {
  const { root } = input;
  const uploadDirectory = uploadDirectoryOf(input);
  if (!uploadDirectory) {
    return { status: "error", error: "Unknown upload" };
  }
  const name = input.name.trim();
  try {
    if (!name || name === "." || name === "..") {
      return { status: "error", error: "Invalid name" };
    }
    if (name.includes("/") || name.includes("\\")) {
      return { status: "error", error: "Name cannot contain path separators" };
    }
    const uploadedFile = await findUploadedFile(uploadDirectory);
    if (!uploadedFile) {
      return { status: "error", error: "Unknown upload" };
    }
    const destination = await resolveDestinationDirectory(root, input.directory);
    if (!destination) {
      return { status: "error", error: "Destination is not a folder" };
    }
    await fs.copyFile(
      uploadedFile,
      path.join(destination.resolvedPath, name),
      constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
    );
    return {
      status: "ok",
      path: normalizeRelativePath({ root, targetPath: path.join(destination.requestedPath, name) }),
    };
  } catch (error) {
    if (errorCode(error) === "EEXIST") {
      return { status: "error", error: `"${name}" already exists` };
    }
    return failure(error);
  } finally {
    await removePlaionUpload(input);
  }
}

function uploadDirectoryOf(input: { paseoHome: string; uploadId: string }): string | null {
  return UPLOAD_ID.test(input.uploadId)
    ? path.join(input.paseoHome, "uploads", input.uploadId)
    : null;
}

export async function removePlaionUpload(input: {
  paseoHome: string;
  uploadId: string;
}): Promise<void> {
  const uploadDirectory = uploadDirectoryOf(input);
  if (uploadDirectory) {
    await fs.rm(uploadDirectory, { recursive: true, force: true });
  }
}

export interface PlaionFilesSessionOptions {
  emit(message: SessionOutboundMessage): void;
  daemonState: DaemonStateGuard;
  paseoHome: string;
}

/** Answers the `plaion.fs.*` requests of one client session. */
export class PlaionFilesSession {
  constructor(private readonly options: PlaionFilesSessionOptions) {}

  /** Undefined when `message` is not one of this session's requests. */
  dispatch(message: SessionInboundMessage): Promise<void> | undefined {
    switch (message.type) {
      case "plaion.fs.entry.move.request":
        return this.handleMove(message);
      case "plaion.fs.entry.import.request":
        return this.handleImport(message);
      default:
        return undefined;
    }
  }

  private refuses(cwd: string, ...relativePaths: string[]): boolean {
    return relativePaths.some((relativePath) =>
      this.options.daemonState.reachesDaemonState({ cwd, relativePath }),
    );
  }

  private async handleMove(request: PlaionFileEntryMoveRequest): Promise<void> {
    const { cwd, destinationDirectory } = request;
    const movedPath = path.join(destinationDirectory, path.basename(request.path));
    const result = this.refuses(cwd, request.path, destinationDirectory, movedPath)
      ? ({ status: "error", error: DAEMON_STATE_ACCESS_MESSAGE } as const)
      : await movePlaionEntry({ root: cwd, relativePath: request.path, destinationDirectory });
    this.options.emit({
      type: "plaion.fs.entry.move.response",
      payload: toPayload(result, request.requestId),
    });
  }

  private async handleImport(request: PlaionFileEntryImportRequest): Promise<void> {
    const { cwd, directory, name, uploadId } = request;
    const { paseoHome } = this.options;
    let result: ExplorerEntryMutationResult;
    if (this.refuses(cwd, directory, path.join(directory, name))) {
      await removePlaionUpload({ paseoHome, uploadId });
      result = { status: "error", error: DAEMON_STATE_ACCESS_MESSAGE };
    } else {
      result = await importPlaionUpload({ root: cwd, directory, name, uploadId, paseoHome });
    }
    this.options.emit({
      type: "plaion.fs.entry.import.response",
      payload: toPayload(result, request.requestId),
    });
  }
}

function toPayload(result: ExplorerEntryMutationResult, requestId: string) {
  return {
    path: result.status === "ok" ? result.path : null,
    success: result.status === "ok",
    error: result.status === "ok" ? null : result.error,
    requestId,
  };
}
