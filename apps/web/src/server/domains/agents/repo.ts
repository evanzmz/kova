import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { agentChatMessages, agents, users } from "@/db/schema";
import type { AgentShareStatus, MessageAttachment, WorkspaceRole } from "@kova/protocol";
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

function normalizeShareStatus(
  raw: string | null | undefined,
  createdByUserId: string | null | undefined
): AgentShareStatus {
  if (!createdByUserId) return "approved";
  if (raw === "pending" || raw === "approved" || raw === "rejected") return raw;
  return "private";
}

function mapAgentRow(
  row: typeof agents.$inferSelect,
  createdByName?: string | null
): CustomAgentItem {
  const tone = VALID_TONES.has(row.avatarTone)
    ? (row.avatarTone as CustomAgentItem["avatarTone"])
    : "violet";
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdByUserId: row.createdByUserId ?? undefined,
    createdByName: createdByName ?? undefined,
    shareStatus: normalizeShareStatus(row.shareStatus, row.createdByUserId),
    shareRequestedAt: row.shareRequestedAt ? toIso(row.shareRequestedAt) : undefined,
    shareReviewedByUserId: row.shareReviewedByUserId ?? undefined,
    shareReviewedAt: row.shareReviewedAt ? toIso(row.shareReviewedAt) : undefined,
    shareRejectReason: row.shareRejectReason ?? undefined,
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

export async function listCustomAgents(
  workspaceIds: string[],
  options?: { userId?: string; rolesByWorkspace?: Record<string, WorkspaceRole> }
): Promise<CustomAgentItem[]> {
  if (workspaceIds.length === 0) return [];
  const rows = await db
    .select({
      agent: agents,
      creatorName: users.name,
    })
    .from(agents)
    .leftJoin(users, eq(agents.createdByUserId, users.id))
    .where(and(inArray(agents.workspaceId, workspaceIds), eq(agents.isDefault, false)))
    .orderBy(asc(agents.createdAt));

  const mapped = rows.map(({ agent, creatorName }) => mapAgentRow(agent, creatorName));
  if (!options?.userId) {
    return mapped;
  }

  const viewerId = options.userId;
  const roles = options.rolesByWorkspace ?? {};
  return mapped.filter((agent) => {
    if (agent.shareStatus === "approved") return true;
    if (agent.createdByUserId === viewerId) return true;
    const role = roles[agent.workspaceId];
    const isAdmin = role === "owner" || role === "admin";
    return isAdmin && agent.shareStatus === "pending";
  });
}

export async function getAgentRecord(agentId: string): Promise<CustomAgentItem | null> {
  const [row] = await db
    .select({
      agent: agents,
      creatorName: users.name,
    })
    .from(agents)
    .leftJoin(users, eq(agents.createdByUserId, users.id))
    .where(eq(agents.id, agentId))
    .limit(1);
  return row ? mapAgentRow(row.agent, row.creatorName) : null;
}

export async function createCustomAgentRecord(input: {
  workspaceId: string;
  createdByUserId?: string;
  shareStatus?: AgentShareStatus;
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
    .slice(0, 26);
  const baseHandle = cleanHandle || `agent-${id.slice(-6)}`;

  const existingRows = await db
    .select({ handle: agents.handle })
    .from(agents)
    .where(eq(agents.workspaceId, input.workspaceId));
  const existingHandles = new Set(existingRows.map((r) => r.handle.toLowerCase()));
  let finalHandle = baseHandle;
  let suffix = 2;
  while (existingHandles.has(finalHandle.toLowerCase())) {
    finalHandle = `${baseHandle}-${suffix}`;
    suffix += 1;
  }

  const avatarText = (input.avatarText?.trim() || cleanName.slice(0, 2) || "AI").slice(0, 2);
  const avatarTone =
    input.avatarTone && VALID_TONES.has(input.avatarTone) ? input.avatarTone : "violet";
  const shareStatus: AgentShareStatus = input.shareStatus ?? "private";
  const now = new Date();

  const [inserted] = await db
    .insert(agents)
    .values({
      id,
      workspaceId: input.workspaceId,
      createdByUserId: input.createdByUserId ?? null,
      shareStatus,
      ...(shareStatus === "approved" && input.createdByUserId
        ? {
            shareReviewedByUserId: input.createdByUserId,
            shareReviewedAt: now,
          }
        : {}),
      handle: finalHandle,
      name: cleanName,
      role: input.role?.trim() || null,
      systemPrompt: input.systemPrompt?.trim() || null,
      avatarText,
      avatarTone,
      isDefault: false,
      createdAt: now,
    })
    .returning();

  const creatorRow = input.createdByUserId
    ? await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, input.createdByUserId))
        .limit(1)
    : [];

  return mapAgentRow(inserted, creatorRow[0]?.name);
}

export async function updateCustomAgentRecord(
  agentId: string,
  patch: {
    name?: string;
    role?: string | null;
    systemPrompt?: string | null;
    avatarText?: string;
    avatarTone?: CustomAgentItem["avatarTone"];
  }
): Promise<CustomAgentItem | null> {
  const [existing] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.isDefault, false)))
    .limit(1);
  if (!existing) return null;

  const updates: Partial<typeof agents.$inferInsert> = {};
  if (patch.name !== undefined && patch.name.trim()) {
    updates.name = patch.name.trim();
  }
  if (patch.role !== undefined) {
    updates.role = patch.role?.trim() || null;
  }
  if (patch.systemPrompt !== undefined) {
    updates.systemPrompt = patch.systemPrompt?.trim() || null;
  }
  if (patch.avatarText !== undefined && patch.avatarText.trim()) {
    updates.avatarText = patch.avatarText.trim().slice(0, 2);
  }
  if (patch.avatarTone !== undefined && VALID_TONES.has(patch.avatarTone)) {
    updates.avatarTone = patch.avatarTone;
  }

  if (Object.keys(updates).length > 0) {
    await db.update(agents).set(updates).where(eq(agents.id, agentId));
  }
  return getAgentRecord(agentId);
}

export async function updateCustomAgentShareState(
  agentId: string,
  patch: {
    shareStatus: AgentShareStatus;
    shareRequestedAt?: Date | null;
    shareReviewedByUserId?: string | null;
    shareReviewedAt?: Date | null;
    shareRejectReason?: string | null;
  }
): Promise<CustomAgentItem | null> {
  await db
    .update(agents)
    .set({
      shareStatus: patch.shareStatus,
      ...(patch.shareRequestedAt !== undefined ? { shareRequestedAt: patch.shareRequestedAt } : {}),
      ...(patch.shareReviewedByUserId !== undefined
        ? { shareReviewedByUserId: patch.shareReviewedByUserId }
        : {}),
      ...(patch.shareReviewedAt !== undefined ? { shareReviewedAt: patch.shareReviewedAt } : {}),
      ...(patch.shareRejectReason !== undefined
        ? { shareRejectReason: patch.shareRejectReason }
        : {}),
    })
    .where(and(eq(agents.id, agentId), eq(agents.isDefault, false)));

  return getAgentRecord(agentId);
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
