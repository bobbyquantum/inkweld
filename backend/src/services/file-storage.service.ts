import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { extension, lookup } from 'mime-types';
import { config } from '../config/env';
import { BadRequestError } from '../errors';
import { isStorageSegment } from '../utils/storage-segment';
import { logger } from './logger.service';
import type { SlotNamespace } from './storage.service';
import { firstResultSequential } from '@inkweld/async';

/** Whether an operation failed because the file or directory isn't there. */
export function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

export class FileStorageService {
  private readonly basePath: string;

  constructor() {
    this.basePath = config.dataPath;
  }

  /**
   * Validate that a path component stays one segment of the path
   * ({@link isStorageSegment}). Throws if it would escape its directory.
   */
  private validatePathComponent(component: string, label: string): void {
    if (!isStorageSegment(component)) {
      throw new BadRequestError(`Invalid ${label}: path traversal detected`);
    }
  }

  /**
   * Validate that a resolved path is within the expected base directory.
   */
  private ensureWithinBase(resolvedPath: string, basePath: string): void {
    const normalizedResolved = path.resolve(resolvedPath);
    const normalizedBase = path.resolve(basePath);
    if (
      !normalizedResolved.startsWith(normalizedBase + path.sep) &&
      normalizedResolved !== normalizedBase
    ) {
      throw new Error('Path traversal detected: resolved path escapes base directory');
    }
  }

  /**
   * Get the path for a user's project directory
   */
  getProjectPath(username: string, projectSlug: string): string {
    this.validatePathComponent(username, 'username');
    this.validatePathComponent(projectSlug, 'project slug');
    return path.join(this.basePath, username, projectSlug);
  }

  /**
   * Ensure a project directory exists
   */
  async ensureProjectDirectory(username: string, projectSlug: string): Promise<void> {
    const projectPath = this.getProjectPath(username, projectSlug);
    await fs.mkdir(projectPath, { recursive: true });
  }

  /** Rejects if the project's directory can't take `bytes` more at the moment. */
  async assertProjectWritable(username: string, projectSlug: string, bytes: number): Promise<void> {
    await this.ensureProjectDirectory(username, projectSlug);
    const projectPath = this.getProjectPath(username, projectSlug);
    const { blocks, bavail, bsize } = await fs.statfs(projectPath);
    // Some network drives report no sizes at all.
    if (blocks > 0 && bavail * bsize < bytes) {
      throw new Error(`Only ${bavail * bsize} bytes are free on the disk, ${bytes} are needed`);
    }
    // There can be room and still no way to write: a quota, a disk that turned read-only.
    const trialPath = path.join(projectPath, `.${randomUUID()}.tmp`);
    try {
      await fs.writeFile(trialPath, new Uint8Array(4096));
    } finally {
      await fs.rm(trialPath, { force: true });
    }
  }

  /**
   * Save a file to a project directory
   */
  async saveProjectFile(
    username: string,
    projectSlug: string,
    filename: string,
    data: Buffer | string
  ): Promise<string> {
    const filePath = await this.prepareProjectFilePath(username, projectSlug, filename);
    await this.writeWhole(filePath, data);
    return filePath;
  }

  /**
   * Write a file under another name beside its place, and move it there once it
   * is on the disk. A write that breaks off, as on a full disk, leaves what the
   * name held before: never half a file or an empty one, which devices would
   * take for a newer version of their own whole copy.
   */
  private async writeWhole(filePath: string, data: Buffer | string): Promise<void> {
    // The dot keeps it out of the lists of the project's files.
    const partPath = path.join(path.dirname(filePath), `.${randomUUID()}.tmp`);
    try {
      const file = await fs.open(partPath, 'w');
      try {
        await file.writeFile(data);
        await file.sync();
      } finally {
        await file.close();
      }
      await fs.rename(partPath, filePath);
    } catch (error) {
      await fs.rm(partPath, { force: true });
      throw error;
    }
  }

  /**
   * Store a file only if there is none by that name, in one step, so of two
   * overlapping calls exactly one stores it. Resolves to whether this one did.
   */
  async createProjectFile(
    username: string,
    projectSlug: string,
    filename: string,
    data: Buffer | string
  ): Promise<boolean> {
    const filePath = await this.prepareProjectFilePath(username, projectSlug, filename);
    try {
      await fs.writeFile(filePath, data, { flag: 'wx' });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      // Half a file would hold the name, and nothing could store the whole one.
      await fs.rm(filePath, { force: true });
      throw error;
    }
  }

  /** The path to write a project file to, with its directories in place. */
  private async prepareProjectFilePath(
    username: string,
    projectSlug: string,
    filename: string
  ): Promise<string> {
    await this.ensureProjectDirectory(username, projectSlug);
    const projectPath = this.getProjectPath(username, projectSlug);
    const filePath = path.join(projectPath, filename);
    this.ensureWithinBase(filePath, projectPath);
    // Filenames may name a subdirectory (published files live in
    // `published/<id>`), which a project's first such write must create.
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    return filePath;
  }

  /**
   * Read a file from a project directory
   */
  async readProjectFile(username: string, projectSlug: string, filename: string): Promise<Buffer> {
    const projectPath = this.getProjectPath(username, projectSlug);
    const filePath = path.join(projectPath, filename);
    this.ensureWithinBase(filePath, projectPath);
    return await fs.readFile(filePath);
  }

  /**
   * Check if a file exists in a project directory
   */
  async projectFileExists(
    username: string,
    projectSlug: string,
    filename: string
  ): Promise<boolean> {
    const projectPath = this.getProjectPath(username, projectSlug);
    const filePath = path.join(projectPath, filename);
    this.ensureWithinBase(filePath, projectPath);
    return await this.pathExists(filePath);
  }

  /**
   * Size in bytes of a file in a project directory, or `null` when there is
   * no such file.
   */
  async getProjectFileSize(
    username: string,
    projectSlug: string,
    filename: string
  ): Promise<number | null> {
    const projectPath = this.getProjectPath(username, projectSlug);
    const filePath = path.join(projectPath, filename);
    this.ensureWithinBase(filePath, projectPath);
    try {
      const stats = await fs.stat(filePath);
      return stats.isFile() ? stats.size : null;
    } catch {
      return null;
    }
  }

  /**
   * Delete a file from a project directory
   */
  async deleteProjectFile(username: string, projectSlug: string, filename: string): Promise<void> {
    const projectPath = this.getProjectPath(username, projectSlug);
    const filePath = path.join(projectPath, filename);
    this.ensureWithinBase(filePath, projectPath);
    await fs.unlink(filePath);
  }

  /**
   * Delete an entire project directory
   */
  async deleteProjectDirectory(username: string, projectSlug: string): Promise<void> {
    const projectPath = this.getProjectPath(username, projectSlug);
    try {
      await fs.rm(projectPath, { recursive: true, force: true });
    } catch (error) {
      logger.error('FileStorage', 'Error deleting project directory', error);
    }
  }

  /**
   * Compute the total on-disk size (in bytes) of a project directory,
   * including nested subdirectories such as the `.yjs` LevelDB store.
   *
   * Used to report the approximate size of a project's document/data storage
   * on the Bun/Node filesystem runtime. Returns 0 when the directory does not
   * exist yet.
   */
  async getProjectDirectorySize(username: string, projectSlug: string): Promise<number> {
    const projectPath = this.getProjectPath(username, projectSlug);
    let total = 0;

    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return; // Directory (or parent) doesn't exist yet
      }
      // Sizes are summed, so entries can be walked concurrently.
      await Promise.all(
        entries.map(async (entry) => {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await walk(full);
          } else if (entry.isFile()) {
            try {
              const stats = await fs.stat(full);
              total += stats.size;
            } catch {
              // Best-effort — skip unreadable files
            }
          }
        })
      );
    };

    await walk(projectPath);
    return total;
  }

  private async pathExists(target: string): Promise<boolean> {
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Rename a project directory (when project slug changes)
   */
  async renameProjectDirectory(username: string, oldSlug: string, newSlug: string): Promise<void> {
    const oldPath = this.getProjectPath(username, oldSlug);
    const newPath = this.getProjectPath(username, newSlug);

    if (!(await this.pathExists(oldPath))) {
      logger.info('FileStorage', `No directory to rename: ${oldPath}`);
      return;
    }

    if (await this.pathExists(newPath)) {
      throw new Error(`Target directory already exists: ${newPath}`);
    }

    // Rename the directory
    await fs.rename(oldPath, newPath);
    logger.info('FileStorage', `Renamed project directory: ${oldSlug} -> ${newSlug}`);
  }

  /**
   * Get user avatar path
   */
  getUserAvatarPath(username: string): string {
    this.validatePathComponent(username, 'username');
    return path.join(this.basePath, 'avatars', `${username}.png`);
  }

  /**
   * Save user avatar
   */
  async saveUserAvatar(username: string, data: Buffer): Promise<void> {
    const avatarDir = path.join(this.basePath, 'avatars');
    await fs.mkdir(avatarDir, { recursive: true });
    await this.writeWhole(this.getUserAvatarPath(username), data);
  }

  /**
   * Get user avatar
   */
  async getUserAvatar(username: string): Promise<Buffer> {
    const avatarPath = this.getUserAvatarPath(username);
    return await fs.readFile(avatarPath);
  }

  /**
   * Check if user has avatar
   */
  async hasUserAvatar(username: string): Promise<boolean> {
    // getUserAvatarPath throws on a bad username; keep that a rejection
    return await this.pathExists(this.getUserAvatarPath(username));
  }

  /**
   * Delete user avatar. One that isn't there is no failure, a disk that can't
   * be read or written is.
   */
  async deleteUserAvatar(username: string): Promise<void> {
    const avatarPath = this.getUserAvatarPath(username);
    try {
      await fs.unlink(avatarPath);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }

  /**
   * List all files in a project directory
   * @param username - Project owner username
   * @param projectSlug - Project slug
   * @param prefix - Optional prefix to filter files (e.g., 'media/' for only media files)
   * @returns Array of file info objects
   */
  async listProjectFiles(
    username: string,
    projectSlug: string,
    prefix?: string
  ): Promise<Array<{ filename: string; size: number; mimeType?: string; uploadedAt?: Date }>> {
    const projectPath = this.getProjectPath(username, projectSlug);

    let entries;
    try {
      entries = await fs.readdir(projectPath, { withFileTypes: true });
    } catch (error) {
      // A project has no directory before its first file.
      if (isMissing(error)) return [];
      throw error;
    }

    // Skip non-media files and internal files, and apply the prefix filter
    const files = entries.filter(
      (entry) =>
        entry.isFile() &&
        !entry.name.startsWith('.') &&
        !entry.name.endsWith('.level') &&
        (!prefix || entry.name.startsWith(prefix))
    );

    // Each stat is independent; Promise.all keeps the directory order.
    const listed = await Promise.all(
      files.map(async (entry) => {
        const filePath = path.join(projectPath, entry.name);
        let stats;
        try {
          stats = await fs.stat(filePath);
        } catch (error) {
          // Deleted since the directory was read. The others are still there,
          // and a device that is told otherwise uploads all of them again.
          if (isMissing(error)) return null;
          throw error;
        }

        // Determine mime type from extension
        const mimeType = lookup(entry.name) || undefined;

        return {
          filename: entry.name,
          size: stats.size,
          mimeType: typeof mimeType === 'string' ? mimeType : undefined,
          uploadedAt: stats.mtime,
        };
      })
    );
    return listed.filter((file) => file !== null);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Single-slot images (branding backgrounds, per-user backgrounds)
  //
  // Each of these is one replaceable file per key rather than a library, which
  // is why they get a flat directory instead of the project namespace. Unlike
  // avatars the format is not fixed to PNG: when sharp is unavailable (Workers,
  // or a failed native build) the upload is stored as-is, so the extension has
  // to record what was actually written and reads have to probe for it.
  // ───────────────────────────────────────────────────────────────────────────

  /** Image extensions a single-slot file may have been stored under. */
  private static readonly SLOT_EXTENSIONS = ['webp', 'jpg', 'jpeg', 'png', 'gif', 'avif'] as const;

  /**
   * Map a content type to the extension we store it under. Anything outside the
   * probe list is refused: a file stored under an extension reads never look for
   * would be orphaned, invisible to `getSlotImage` and `deleteSlotImage` alike.
   */
  private extensionForContentType(contentType: string): string {
    const ext = extension(contentType);
    if (
      typeof ext === 'string' &&
      (FileStorageService.SLOT_EXTENSIONS as readonly string[]).includes(ext)
    ) {
      return ext;
    }
    throw new BadRequestError(`Unsupported image content type: ${contentType}`);
  }

  private slotDir(namespace: SlotNamespace): string {
    return path.join(this.basePath, namespace);
  }

  private slotPath(namespace: SlotNamespace, key: string, ext: string): string {
    this.validatePathComponent(key, 'slot key');
    const slotPath = path.join(this.slotDir(namespace), `${key}.${ext}`);
    this.ensureWithinBase(slotPath, this.slotDir(namespace));
    return slotPath;
  }

  /**
   * Write a single-slot image, then remove any variant stored before, so a
   * format change (png → webp) does not leave two files fighting to be found
   * and a failed write leaves the previous image.
   */
  async saveSlotImage(
    namespace: SlotNamespace,
    key: string,
    data: Buffer,
    contentType: string
  ): Promise<void> {
    const ext = this.extensionForContentType(contentType);
    const slotPath = this.slotPath(namespace, key, ext);
    await this.inSlotOrder(namespace, key, async () => {
      await fs.mkdir(this.slotDir(namespace), { recursive: true });
      await this.writeWhole(slotPath, data);
      await this.deleteSlotVariants(
        namespace,
        key,
        FileStorageService.SLOT_EXTENSIONS.filter((variant) => variant !== ext)
      );
    });
  }

  /** The last change of each slot that is under way, for all instances of this service. */
  private static readonly slotChanges = new Map<string, Promise<void>>();

  /**
   * Change a slot once the changes before it are done. Of two at the same time,
   * each would otherwise take the other's image for the previous one.
   */
  private async inSlotOrder(
    namespace: SlotNamespace,
    key: string,
    change: () => Promise<void>
  ): Promise<void> {
    const { slotChanges } = FileStorageService;
    const slot = path.join(this.slotDir(namespace), key);
    const changed = (slotChanges.get(slot) ?? Promise.resolve()).then(change);
    const done = changed.catch(() => undefined);
    slotChanges.set(slot, done);
    try {
      await changed;
    } finally {
      if (slotChanges.get(slot) === done) slotChanges.delete(slot);
    }
  }

  /**
   * Read a single-slot image, probing the known extensions. Returns null when
   * nothing is stored for the key.
   */
  async getSlotImage(
    namespace: SlotNamespace,
    key: string
  ): Promise<{ data: Buffer; contentType: string } | null> {
    // Sequential: probe extensions in order and stop at the first stored variant.
    const found = await firstResultSequential(FileStorageService.SLOT_EXTENSIONS, async (ext) => {
      const slotPath = this.slotPath(namespace, key, ext);
      try {
        const data = await fs.readFile(slotPath);
        const mimeType = lookup(slotPath);
        return {
          data,
          contentType: typeof mimeType === 'string' ? mimeType : 'application/octet-stream',
        };
      } catch (error) {
        if (!isMissing(error)) throw error;
        return undefined;
      }
    });
    return found ?? null;
  }

  async hasSlotImage(namespace: SlotNamespace, key: string): Promise<boolean> {
    // Sequential: stop at the first extension that exists.
    const found = await firstResultSequential(FileStorageService.SLOT_EXTENSIONS, async (ext) => {
      try {
        await fs.access(this.slotPath(namespace, key, ext));
        return true;
      } catch {
        // Try the next extension.
        return undefined;
      }
    });
    return found === true;
  }

  /** Delete every stored variant for a slot. Missing files are not an error. */
  async deleteSlotImage(namespace: SlotNamespace, key: string): Promise<void> {
    await this.inSlotOrder(namespace, key, () =>
      this.deleteSlotVariants(namespace, key, FileStorageService.SLOT_EXTENSIONS)
    );
  }

  private async deleteSlotVariants(
    namespace: SlotNamespace,
    key: string,
    extensions: readonly string[]
  ): Promise<void> {
    // Each variant is a separate file, so they can be removed concurrently.
    await Promise.all(
      extensions.map(async (ext) => {
        try {
          await fs.unlink(this.slotPath(namespace, key, ext));
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
      })
    );
  }
}

// Create singleton instance
export const fileStorageService = new FileStorageService();
