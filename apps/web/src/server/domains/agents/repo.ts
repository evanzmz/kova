import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agentChatMessages, agents } from "@/db/schema";
import type { MessageAttachment } from "@kova/protocol";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";
import type {
  AgentChatMessageItem,
  CustomAgentItem,
  MemberKind,
  ToolCallTrace,
} from "@/types/workbench";

function toIso(date: Date | string): string {
  return date instanceof Date ? date.toISOString() : new Date(date).toISOString();
}

const VALID_TONES = new Set(["neutral", "blue", "violet", "emerald", "amber"]);

function mapAgentRow(row: typeof agents.$inferSelect): CustomAgentItem {
  const tone = VALID_TONES.has(row.avatarTone)
    ? (row.avatarTone as CustomAgentItem["avatarTone"])
    : "violet";
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    handle: row.handle,
    name: row.name,
    role: row.role ?? undefined,
    systemPrompt: row.systemPrompt ?? undefined,
    provider: row.provider ?? undefined,
    model: row.model ?? undefined,
    avatarText: row.avatarText,
    avatarTone: tone,
    createdAt: toIso(row.createdAt),
  };
}

function mapAgentChatMessageRow(row: typeof agentChatMessages.$inferSelect): AgentChatMessageItem {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    targetKey: row.targetKey,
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

export async function listCustomAgents(workspaceIds: string[]): Promise<CustomAgentItem[]> {
  if (workspaceIds.length === 0) return [];
  const rows = await db
    .select()
    .from(agents)
    .where(and(inArray(agents.workspaceId, workspaceIds), eq(agents.isDefault, false)))
    .orderBy(asc(agents.createdAt));
  return rows.map(mapAgentRow);
}

export async function getAgentRecord(agentId: string): Promise<CustomAgentItem | null> {
  const [row] = await db.select().from(agents).where(eq(agents.id, agentId)).limit(1);
  return row ? mapAgentRow(row) : null;
}

export async function createCustomAgentRecord(input: {
  workspaceId: string;
  name: string;
  handle: string;
  role?: string;
  systemPrompt?: string;
  avatarText?: string;
  avatarTone?: CustomAgentItem["avatarTone"];
}): Promise<CustomAgentItem> {
  const id = `agent-${randomUUID().slice(0, 12)}`;
  const cleanName = input.name.trim();
  const cleanHandle = input.handle
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32);
  const finalHandle = cleanHandle || `agent-${id.slice(-6)}`;
  const avatarText = (input.avatarText?.trim() || cleanName.slice(0, 2) || "AI").slice(0, 2);
  const avatarTone =
    input.avatarTone && VALID_TONES.has(input.avatarTone) ? input.avatarTone : "violet";

  const [inserted] = await db
    .insert(agents)
    .values({
      id,
      workspaceId: input.workspaceId,
      handle: finalHandle,
      name: cleanName,
      role: input.role?.trim() || null,
      systemPrompt: input.systemPrompt?.trim() || null,
      avatarText,
      avatarTone,
      isDefault: false,
    })
    .returning();

  return mapAgentRow(inserted);
}

export async function deleteCustomAgentRecord(agentId: string): Promise<boolean> {
  const deleted = await db
    .delete(agents)
    .where(and(eq(agents.id, agentId), eq(agents.isDefault, false)))
    .returning({ id: agents.id });
  return deleted.length > 0;
}

export async function listAgentChatMessages(
  workspaceId: string,
  userId: string,
  targetKey: string
): Promise<AgentChatMessageItem[]> {
  const rows = await db
    .select()
    .from(agentChatMessages)
    .where(
      and(
        eq(agentChatMessages.workspaceId, workspaceId),
        eq(agentChatMessages.userId, userId || DEFAULT_LOCAL_USER_ID),
        eq(agentChatMessages.targetKey, targetKey)
      )
    )
    .orderBy(asc(agentChatMessages.createdAt));

  return rows.map(mapAgentChatMessageRow);
}

export async function listAllAgentChatMessagesByTarget(
  userId: string,
  workspaceIds: string[]
): Promise<Record<string, AgentChatMessageItem[]>> {
  if (workspaceIds.length === 0) return {};
  const rows = await db
    .select()
    .from(agentChatMessages)
    .where(
      and(
        eq(agentChatMessages.userId, userId || DEFAULT_LOCAL_USER_ID),
        inArray(agentChatMessages.workspaceId, workspaceIds)
      )
    )
    .orderBy(asc(agentChatMessages.createdAt));

  const grouped: Record<string, AgentChatMessageItem[]> = {};
  for (const row of rows) {
    const mapped = mapAgentChatMessageRow(row);
    if (!grouped[mapped.targetKey]) {
      grouped[mapped.targetKey] = [];
    }
    grouped[mapped.targetKey].push(mapped);
  }
  return grouped;
}

export async function appendAgentChatMessage(input: {
  workspaceId: string;
  userId?: string;
  targetKey: string;
  senderId: string;
  senderName: string;
  senderHandle: string;
  senderKind: MemberKind;
  content: string;
  thinking?: string;
  attachments?: MessageAttachment[];
  toolCalls?: ToolCallTrace[];
  modelLabel?: string;
}): Promise<AgentChatMessageItem> {
  const id = `acm-${randomUUID().slice(0, 12)}`;
  const [inserted] = await db
    .insert(agentChatMessages)
    .values({
      id,
      workspaceId: input.workspaceId,
      userId: input.userId || DEFAULT_LOCAL_USER_ID,
      targetKey: input.targetKey,
      senderId: input.senderId,
      senderName: input.senderName,
      senderHandle: input.senderHandle,
      senderKind: input.senderKind,
      content: input.content,
      thinking: input.thinking ?? null,
      attachments: input.attachments ?? null,
      toolCalls: input.toolCalls ?? null,
      modelLabel: input.modelLabel ?? null,
    })
    .returning();

  return mapAgentChatMessageRow(inserted);
}

export async function resetAgentChatConversation(
  workspaceId: string,
  userId: string,
  targetKey: string
): Promise<void> {
  await db
    .delete(agentChatMessages)
    .where(
      and(
        eq(agentChatMessages.workspaceId, workspaceId),
        eq(agentChatMessages.userId, userId || DEFAULT_LOCAL_USER_ID),
        eq(agentChatMessages.targetKey, targetKey)
      )
    );
}
