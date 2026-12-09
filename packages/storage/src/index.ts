import { LocalFsStorage, getKovaDataDir, normalizeStorageKey } from "./drivers/local-fs";
import { S3Storage, resolveS3StorageConfigFromEnv, type S3StorageConfig } from "./drivers/s3";
import type { StorageAdapter } from "./types";

let storageSingleton: StorageAdapter | null = null;

export function createStorageFromEnv(): StorageAdapter {
  const driver = process.env.KOVA_STORAGE_DRIVER?.trim().toLowerCase();
  if (driver === "s3" || driver === "rustfs") {
    return new S3Storage(resolveS3StorageConfigFromEnv());
  }
  return new LocalFsStorage(getKovaDataDir());
}

/**
 * Returns the configured StorageAdapter singleton.
 * - `KOVA_STORAGE_DRIVER=s3` (or `rustfs`): uses `S3Storage` against RustFS / S3-compatible store
 * - Default (`local-fs`): uses `LocalFsStorage` rooted at `~/.kova` (or `KOVA_DATA_DIR`)
 */
export function getStorage(): StorageAdapter {
  if (!storageSingleton) {
    storageSingleton = createStorageFromEnv();
  }
  return storageSingleton;
}

export { getKovaDataDir, LocalFsStorage, normalizeStorageKey };
export { resolveS3StorageConfigFromEnv, S3Storage, type S3StorageConfig };
export {
  deleteSessionSnapshotFromStorage,
  readSessionSnapshotFromStorage,
  writeSessionSnapshotToStorage,
  type SessionSnapshotTarget,
  type SessionTranscriptEntry,
} from "./session-store";
export {
  DEFAULT_LOCAL_USER_ID,
  SANDBOX_USER_VOLUME_DIR,
  SANDBOX_WORKSPACE_VOLUME_DIR,
  ensureRoomStorageDirectories,
  ensureTenantDirectories,
  localManagedAgentChatDir,
  localManagedRoomDir,
  localManagedRoomThreadDir,
  localManagedSecretaryDir,
  localManagedTaskDir,
  resolvePersonalArtifactKey,
  resolvePersonalUploadKey,
  resolveRoomArtifactKey,
  resolveRoomUploadKey,
  resolveSessionStorageKey,
  resolveTenantFileKey,
  resolveWorkspaceArtifactKey,
  resolveWorkspaceUploadKey,
  sandboxAgentChatWorkDir,
  sandboxRoomWorkDir,
  sandboxSecretaryWorkDir,
  sandboxTaskWorkDir,
  sanitizeFilename,
  sanitizeTenantSegment,
  userAgentsPrefix,
  userFilesPrefix,
  userPiAgentPrefix,
  userRootPrefix,
  userSessionsPrefix,
  userSkillsPrefix,
  userWorkspaceArtifactsPrefix,
  userWorkspaceRootPrefix,
  userWorkspaceUploadsPrefix,
  workspaceAgentsPrefix,
  workspaceArtifactsPrefix,
  workspaceFilesPrefix,
  workspaceRoomArtifactsPrefix,
  workspaceRoomRootPrefix,
  workspaceRoomUploadsPrefix,
  workspaceRootPrefix,
  workspaceSessionsPrefix,
  workspaceSkillsPrefix,
  workspaceUploadsPrefix,
} from "./paths";
export {
  StoragePathEscapeError,
  type PresignedDownloadUrlOptions,
  type PresignedUploadUrlOptions,
  type StorageAdapter,
  type StorageDriver,
  type StorageEntryStat,
  type TenantFileScope,
  type TenantStorageContext,
} from "./types";
