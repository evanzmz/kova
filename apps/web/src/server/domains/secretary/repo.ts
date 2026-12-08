import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { harnessSessions, secretaryMessages } from "@/db/schema";
import { makeSecretaryScopeKey } from "@/server/infra/realtime";
import type { MessageAttachment } from "@kova/protocol";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type { SecretaryMessageItem } from "@/types/workbench";
import type { MemberKind, ToolCallTrace } from "@/types/workbench";

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

function mapRow(row: typeof secretaryMessages.$inferSelect): SecretaryMessageItem {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    senderId: row.senderId,
    senderName: row.senderName,
    senderHandle: row.senderHandle,
    senderKind: row.senderKind as MemberKind,
    content: row.content,
    thinking: row.thinking ?? undefined,
    attachments: row.attachments ?? undefined,
    toolCalls: row.toolCalls ?? undefined,
    modelLabel: row.modelLabel ?? undefined,
    createdAt: toIso(row.createdAt),
  };
}

export async function listSecretaryMessages(
  workspaceId: string,
  userId = DEFAULT_LOCAL_USER_ID
): Promise<SecretaryMessageItem[]> {
  const rows = await db
    .select()
    .from(secretaryMessages)
    .where(
      and(eq(secretaryMessages.workspaceId, workspaceId), eq(secretaryMessages.userId, userId))
    )
    .orderBy(asc(secretaryMessages.createdAt));

  return rows.map(mapRow);
}

export async function listAllSecretaryMessagesByWorkspace(
  userId = DEFAULT_LOCAL_USER_ID,
  workspaceIds?: string[]
): Promise<Record<string, SecretaryMessageItem[]>> {
  if (workspaceIds && workspaceIds.length === 0) return {};

  const rows = workspaceIds
    ? await db
        .select()
        .from(secretaryMessages)
        .where(
          and(
            eq(secretaryMessages.userId, userId),
            inArray(secretaryMessages.workspaceId, workspaceIds)
          )
        )
        .orderBy(asc(secretaryMessages.createdAt))
    : await db
        .select()
        .from(secretaryMessages)
        .where(eq(secretaryMessages.userId, userId))
        .orderBy(asc(secretaryMessages.createdAt));

  const grouped: Record<string, SecretaryMessageItem[]> = {};
  for (const row of rows) {
    const item = mapRow(row);
    if (!grouped[item.workspaceId]) {
      grouped[item.workspaceId] = [];
    }
    grouped[item.workspaceId].push(item);
  }
  return grouped;
}

export async function appendSecretaryMessage(
  workspaceId: string,
  input: {
    userId?: string;
    senderId: string;
    senderName: string;
    senderHandle: string;
    senderKind: MemberKind;
    content: string;
    thinking?: string;
    attachments?: MessageAttachment[];
    toolCalls?: ToolCallTrace[];
    modelLabel?: string;
  }
): Promise<SecretaryMessageItem> {
  const id = `sec-${randomUUID().slice(0, 10)}`;
  const now = new Date();
  const userId = input.userId?.trim() || DEFAULT_LOCAL_USER_ID;

  const [inserted] = await db
    .insert(secretaryMessages)
    .values({
      id,
      workspaceId,
      userId,
      senderId: input.senderId,
      senderName: input.senderName,
      senderHandle: input.senderHandle,
      senderKind: input.senderKind,
      content: input.content,
      thinking: input.thinking ?? null,
      attachments: input.attachments && input.attachments.length > 0 ? input.attachments : null,
      toolCalls: input.toolCalls && input.toolCalls.length > 0 ? input.toolCalls : null,
      modelLabel: input.modelLabel ?? null,
      createdAt: now,
    })
    .returning();

  return mapRow(inserted);
}

export async function resetSecretaryConversation(
  workspaceId: string,
  userId = DEFAULT_LOCAL_USER_ID
): Promise<void> {
  const scopeKeys = Array.from(new Set([makeSecretaryScopeKey(workspaceId, userId)]));
  await db.transaction(async (tx) => {
    await tx
      .delete(secretaryMessages)
      .where(
        and(eq(secretaryMessages.workspaceId, workspaceId), eq(secretaryMessages.userId, userId))
      );
    await tx.delete(harnessSessions).where(inArray(harnessSessions.scopeKey, scopeKeys));
  });
}
