import { and, desc, eq, ilike, inArray } from "drizzle-orm";
import { db } from "@/db";
import { workspaceFiles } from "@/db/schema";
import type { MessageAttachment, WorkspaceFileItem, WorkspaceFileKind } from "@kova/protocol";

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

export function buildFileDownloadUrl(fileId: string): string {
  return `/api/files/${encodeURIComponent(fileId)}`;
}

export function mapWorkspaceFileRow(row: typeof workspaceFiles.$inferSelect): WorkspaceFileItem {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    kind: (row.kind === "artifact" ? "artifact" : "upload") as WorkspaceFileKind,
    filename: row.filename,
    mimeType: row.mimeType,
    size: row.size,
    storageKey: row.storageKey,
    sandboxPath: row.sandboxPath,
    driver: row.driver === "s3" ? "s3" : "local-fs",
    roomId: row.roomId ?? undefined,
    taskId: row.taskId ?? undefined,
    sessionId: row.sessionId ?? undefined,
    messageId: row.messageId ?? undefined,
    runId: row.runId ?? undefined,
    sourceTool: row.sourceTool ?? undefined,
    downloadUrl: buildFileDownloadUrl(row.id),
    createdAt: toIso(row.createdAt),
  };
}

export function toMessageAttachment(file: WorkspaceFileItem): MessageAttachment {
  return {
    fileId: file.id,
    filename: file.filename,
    mimeType: file.mimeType,
    size: file.size,
    kind: file.kind,
    sandboxPath: file.sandboxPath,
    downloadUrl: file.downloadUrl,
  };
}

export async function insertWorkspaceFileRecord(input: {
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
  roomId?: string | null;
  taskId?: string | null;
  sessionId?: string | null;
  messageId?: string | null;
  runId?: string | null;
  sourceTool?: string | null;
}): Promise<WorkspaceFileItem> {
  const [inserted] = await db
    .insert(workspaceFiles)
    .values({
      id: input.id,
      workspaceId: input.workspaceId,
      userId: input.userId,
      kind: input.kind,
      filename: input.filename,
      mimeType: input.mimeType || "application/octet-stream",
      size: Math.max(0, Math.floor(input.size)),
      storageKey: input.storageKey,
      sandboxPath: input.sandboxPath,
      driver: input.driver,
      roomId: input.roomId ?? null,
      taskId: input.taskId ?? null,
      sessionId: input.sessionId ?? null,
      messageId: input.messageId ?? null,
      runId: input.runId ?? null,
      sourceTool: input.sourceTool ?? null,
      createdAt: new Date(),
    })
    .returning();

  return mapWorkspaceFileRow(inserted);
}

export async function getWorkspaceFileById(fileId: string): Promise<WorkspaceFileItem | null> {
  const [row] = await db
    .select()
    .from(workspaceFiles)
    .where(eq(workspaceFiles.id, fileId))
    .limit(1);
  return row ? mapWorkspaceFileRow(row) : null;
}

export async function listWorkspaceFilesByWorkspace(
  workspaceId: string,
  options?: {
    kind?: WorkspaceFileKind | "all";
    query?: string;
    taskId?: string;
    roomId?: string;
    limit?: number;
  }
): Promise<WorkspaceFileItem[]> {
  const conditions = [eq(workspaceFiles.workspaceId, workspaceId)];

  if (options?.kind && options.kind !== "all") {
    conditions.push(eq(workspaceFiles.kind, options.kind));
  }
  if (options?.taskId?.trim()) {
    conditions.push(eq(workspaceFiles.taskId, options.taskId.trim()));
  }
  if (options?.roomId?.trim()) {
    conditions.push(eq(workspaceFiles.roomId, options.roomId.trim()));
  }
  if (options?.query?.trim()) {
    conditions.push(ilike(workspaceFiles.filename, `%${options.query.trim()}%`));
  }

  const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 100)));

  const rows = await db
    .select()
    .from(workspaceFiles)
    .where(and(...conditions))
    .orderBy(desc(workspaceFiles.createdAt))
    .limit(limit);

  return rows.map(mapWorkspaceFileRow);
}

export async function listAllWorkspaceFiles(limit = 200): Promise<WorkspaceFileItem[]> {
  const rows = await db
    .select()
    .from(workspaceFiles)
    .orderBy(desc(workspaceFiles.createdAt))
    .limit(limit);
  return rows.map(mapWorkspaceFileRow);
}

export async function listWorkspaceFilesByIds(
  workspaceId: string,
  fileIds: string[]
): Promise<WorkspaceFileItem[]> {
  const cleanIds = Array.from(new Set(fileIds.map((id) => id.trim()).filter(Boolean)));
  if (cleanIds.length === 0) return [];

  const rows = await db
    .select()
    .from(workspaceFiles)
    .where(and(eq(workspaceFiles.workspaceId, workspaceId), inArray(workspaceFiles.id, cleanIds)));

  const byId = new Map(rows.map((r) => [r.id, mapWorkspaceFileRow(r)]));
  return cleanIds
    .map((id) => byId.get(id))
    .filter((item): item is WorkspaceFileItem => Boolean(item));
}

export async function listWorkspaceFilesByRunId(
  workspaceId: string,
  runId: string
): Promise<WorkspaceFileItem[]> {
  const rows = await db
    .select()
    .from(workspaceFiles)
    .where(and(eq(workspaceFiles.workspaceId, workspaceId), eq(workspaceFiles.runId, runId)))
    .orderBy(desc(workspaceFiles.createdAt));
  return rows.map(mapWorkspaceFileRow);
}

export async function findArtifactByRunAndPath(
  workspaceId: string,
  runId: string,
  sandboxPath: string
): Promise<WorkspaceFileItem | null> {
  const [row] = await db
    .select()
    .from(workspaceFiles)
    .where(
      and(
        eq(workspaceFiles.workspaceId, workspaceId),
        eq(workspaceFiles.runId, runId),
        eq(workspaceFiles.sandboxPath, sandboxPath)
      )
    )
    .limit(1);
  return row ? mapWorkspaceFileRow(row) : null;
}

export async function bindFilesToContext(
  workspaceId: string,
  fileIds: string[],
  context: {
    roomId?: string;
    taskId?: string;
    sessionId?: string;
    messageId?: string;
  }
): Promise<void> {
  const cleanIds = Array.from(new Set(fileIds.map((id) => id.trim()).filter(Boolean)));
  if (cleanIds.length === 0) return;

  const updates: Partial<typeof workspaceFiles.$inferInsert> = {};
  if (context.roomId) updates.roomId = context.roomId;
  if (context.taskId) updates.taskId = context.taskId;
  if (context.sessionId) updates.sessionId = context.sessionId;
  if (context.messageId) updates.messageId = context.messageId;

  if (Object.keys(updates).length === 0) return;

  await db
    .update(workspaceFiles)
    .set(updates)
    .where(and(eq(workspaceFiles.workspaceId, workspaceId), inArray(workspaceFiles.id, cleanIds)));
}

export async function deleteWorkspaceFileRecord(fileId: string): Promise<WorkspaceFileItem | null> {
  const [deleted] = await db
    .delete(workspaceFiles)
    .where(eq(workspaceFiles.id, fileId))
    .returning();
  return deleted ? mapWorkspaceFileRow(deleted) : null;
}
