export type StorageDriver = "local-fs" | "s3";

export interface StorageEntryStat {
  /** Normalized storage key relative to the storage root (forward-slash separated). */
  key: string;
  name: string;
  kind: "file" | "directory";
  size: number;
  updatedAt: string;
}

export interface TenantStorageContext {
  workspaceId: string;
  userId: string;
}

export type TenantFileScope = "personal" | "workspace";

export class StoragePathEscapeError extends Error {
  readonly code = "STORAGE_PATH_ESCAPE";

  constructor(message = "访问路径非法或越出允许的租户目录范围") {
    super(message);
    this.name = "StoragePathEscapeError";
  }
}

export interface PresignedUploadUrlOptions {
  contentType?: string;
  expiresInSeconds?: number;
}

export interface PresignedDownloadUrlOptions {
  filename?: string;
  inline?: boolean;
  expiresInSeconds?: number;
}

/**
 * Storage abstraction decoupled from concrete backends.
 * - `LocalFsStorage`: jailed inside `~/.kova` (or `KOVA_DATA_DIR`)
 * - `S3Storage`: RustFS / MinIO / AWS S3 / R2 / COS
 */
export interface StorageAdapter {
  readonly driver: StorageDriver;
  readText(key: string): Promise<string | null>;
  readBuffer(key: string): Promise<Buffer | null>;
  writeFile(key: string, data: string | Buffer): Promise<void>;
  appendFile(key: string, data: string | Buffer): Promise<void>;
  deleteFile(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  stat(key: string): Promise<StorageEntryStat | null>;
  listDir(prefix: string): Promise<StorageEntryStat[]>;
  ensureDir(prefix: string): Promise<void>;
  resolveLocalPath?(key: string): string;
  getPresignedUploadUrl?(key: string, options?: PresignedUploadUrlOptions): Promise<string>;
  getPresignedDownloadUrl?(key: string, options?: PresignedDownloadUrlOptions): Promise<string>;
}
