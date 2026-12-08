export type WorkspaceFileKind = "upload" | "artifact";

/**
 * Persistent file metadata stored in PostgreSQL `files` table, linking
 * uploaded attachments and Agent-produced artifacts to workspaces, rooms, tasks, and messages.
 */
export interface WorkspaceFileItem {
  id: string;
  workspaceId: string;
  userId: string;
  kind: WorkspaceFileKind;
  filename: string;
  mimeType: string;
  size: number;
  storageKey: string;
  sandboxPath: string;
  driver: "local-fs" | "s3";
  roomId?: string;
  taskId?: string;
  sessionId?: string;
  messageId?: string;
  runId?: string;
  sourceTool?: string;
  downloadUrl: string;
  createdAt: string;
}

/**
 * Compact attachment reference embedded directly on chat messages for instant inline previews
 * (images, documents, and Agent-delivered artifacts).
 */
export interface MessageAttachment {
  fileId: string;
  filename: string;
  mimeType: string;
  size: number;
  kind: WorkspaceFileKind;
  sandboxPath: string;
  downloadUrl: string;
}

export interface PresignedUploadPlan {
  mode: "presigned-put" | "direct";
  fileId: string;
  storageKey: string;
  sandboxPath: string;
  uploadUrl: string;
  method: "PUT" | "POST";
  headers?: Record<string, string>;
  expiresInSeconds: number;
}
