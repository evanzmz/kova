import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { StoragePathEscapeError, type StorageAdapter, type StorageEntryStat } from "../types";

export function getKovaDataDir(): string {
  const configured = process.env.KOVA_DATA_DIR?.trim();
  if (configured) {
    return path.resolve(/*turbopackIgnore: true*/ configured);
  }
  return path.join(/*turbopackIgnore: true*/ os.homedir(), ".kova");
}

/**
 * Normalizes a storage key to POSIX forward-slash relative form and rejects traversal attempts.
 */
export function normalizeStorageKey(rawKey: string, allowEmpty = false): string {
  if (typeof rawKey !== "string") {
    throw new StoragePathEscapeError("路径必须为字符串");
  }
  if (rawKey.includes("\0")) {
    throw new StoragePathEscapeError("路径包含非法空字符");
  }

  const trimmed = rawKey.trim().replace(/\\/g, "/");
  if (/^[a-zA-Z]:/.test(trimmed)) {
    throw new StoragePathEscapeError("不允许使用绝对盘符路径");
  }

  const stripped = trimmed.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!stripped) {
    if (allowEmpty) return "";
    throw new StoragePathEscapeError("文件路径不能为空");
  }

  const segments = stripped.split("/").filter((s) => s.length > 0);
  for (const seg of segments) {
    if (seg === "." || seg === "..") {
      throw new StoragePathEscapeError("不允许使用相对越级路径（. 或 ..）");
    }
  }

  return segments.join("/");
}

function isErrnoCode(error: unknown, code: string): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: string }).code === code
  );
}

/**
 * Local filesystem StorageAdapter jailed strictly inside `~/.kova` (or `KOVA_DATA_DIR`).
 */
export class LocalFsStorage implements StorageAdapter {
  readonly driver = "local-fs" as const;
  readonly rootDir: string;
  private rootRealPathPromise: Promise<string> | null = null;

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(/*turbopackIgnore: true*/ rootDir ?? getKovaDataDir());
  }

  private async getRootRealPath(): Promise<string> {
    if (!this.rootRealPathPromise) {
      this.rootRealPathPromise = fs
        .mkdir(this.rootDir, { recursive: true })
        .then(() => fs.realpath(this.rootDir));
    }
    return this.rootRealPathPromise;
  }

  resolveLocalPath(key: string): string {
    const normalized = normalizeStorageKey(key, true);
    const resolved = normalized
      ? path.resolve(/*turbopackIgnore: true*/ this.rootDir, normalized)
      : this.rootDir;
    if (resolved !== this.rootDir && !resolved.startsWith(`${this.rootDir}${path.sep}`)) {
      throw new StoragePathEscapeError("解析后的路径超出存储根目录");
    }
    return resolved;
  }

  private async resolveGuardedPath(key: string, allowEmpty = false): Promise<string> {
    const normalized = normalizeStorageKey(key, allowEmpty);
    const absTarget = this.resolveLocalPath(normalized);
    const realRoot = await this.getRootRealPath();

    let probe = absTarget;
    while (true) {
      try {
        const realProbe = await fs.realpath(probe);
        if (realProbe !== realRoot && !realProbe.startsWith(`${realRoot}${path.sep}`)) {
          throw new StoragePathEscapeError("检测到符号链接越界访问");
        }
        break;
      } catch (error) {
        if (error instanceof StoragePathEscapeError) throw error;
        if (!isErrnoCode(error, "ENOENT")) throw error;
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
    }

    return absTarget;
  }

  async ensureDir(prefix: string): Promise<void> {
    const absDir = await this.resolveGuardedPath(prefix, true);
    await fs.mkdir(absDir, { recursive: true });
  }

  async readBuffer(key: string): Promise<Buffer | null> {
    const absPath = await this.resolveGuardedPath(key, false);
    try {
      return await fs.readFile(absPath);
    } catch (error) {
      if (isErrnoCode(error, "ENOENT") || isErrnoCode(error, "EISDIR")) {
        return null;
      }
      throw error;
    }
  }

  async readText(key: string): Promise<string | null> {
    const buf = await this.readBuffer(key);
    return buf === null ? null : buf.toString("utf8");
  }

  async writeFile(key: string, data: string | Buffer): Promise<void> {
    const absPath = await this.resolveGuardedPath(key, false);
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.writeFile(absPath, data);
  }

  async appendFile(key: string, data: string | Buffer): Promise<void> {
    const absPath = await this.resolveGuardedPath(key, false);
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.appendFile(absPath, data);
  }

  async deleteFile(key: string): Promise<void> {
    const absPath = await this.resolveGuardedPath(key, false);
    try {
      await fs.unlink(absPath);
    } catch (error) {
      if (!isErrnoCode(error, "ENOENT")) {
        throw error;
      }
    }
  }

  async exists(key: string): Promise<boolean> {
    const absPath = await this.resolveGuardedPath(key, true);
    try {
      await fs.access(absPath);
      return true;
    } catch {
      return false;
    }
  }

  async stat(key: string): Promise<StorageEntryStat | null> {
    const normalized = normalizeStorageKey(key, true);
    const absPath = await this.resolveGuardedPath(normalized, true);
    try {
      const info = await fs.stat(absPath);
      return {
        key: normalized,
        name: normalized ? path.posix.basename(normalized) : "",
        kind: info.isDirectory() ? "directory" : "file",
        size: info.size,
        updatedAt: info.mtime.toISOString(),
      };
    } catch (error) {
      if (isErrnoCode(error, "ENOENT")) return null;
      throw error;
    }
  }

  async listDir(prefix: string): Promise<StorageEntryStat[]> {
    const normalizedPrefix = normalizeStorageKey(prefix, true);
    const absDir = await this.resolveGuardedPath(normalizedPrefix, true);
    try {
      const dirents = await fs.readdir(absDir, { withFileTypes: true });
      const results: StorageEntryStat[] = [];

      for (const entry of dirents) {
        if (entry.name.startsWith(".DS_Store")) continue;
        const childKey = normalizedPrefix ? `${normalizedPrefix}/${entry.name}` : entry.name;
        const childAbs = path.join(absDir, entry.name);
        try {
          const info = await fs.stat(childAbs);
          results.push({
            key: childKey,
            name: entry.name,
            kind: entry.isDirectory() ? "directory" : "file",
            size: info.size,
            updatedAt: info.mtime.toISOString(),
          });
        } catch {
          // Skip broken symlinks or concurrently deleted entries
        }
      }

      return results.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    } catch (error) {
      if (isErrnoCode(error, "ENOENT") || isErrnoCode(error, "ENOTDIR")) {
        return [];
      }
      throw error;
    }
  }
}
