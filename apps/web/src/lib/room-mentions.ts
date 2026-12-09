import type { ChatMessageItem } from "@/types/workbench";

/**
 * Checks whether a chat message mentions the given user (by handle, display name, or `@all` / `@所有人`),
 * checking both structured `mentions` metadata and raw `@token` occurrences in message text.
 */
export function doesMessageMentionUser(
  message: Pick<ChatMessageItem, "mentions" | "content">,
  user?: { handle?: string | null; name?: string | null } | null
): boolean {
  if (!user) return false;
  const targets = new Set<string>();
  const handle = user.handle?.trim().toLowerCase();
  const name = user.name?.trim().toLowerCase();
  if (handle) targets.add(handle);
  if (name) targets.add(name);
  if (targets.size === 0) return false;

  const broadcastTokens = new Set(["all", "everyone", "所有人", "全体成员"]);

  if (Array.isArray(message.mentions)) {
    for (const item of message.mentions) {
      const normalized = item.trim().toLowerCase();
      if (targets.has(normalized) || broadcastTokens.has(normalized)) {
        return true;
      }
    }
  }

  const content = message.content ?? "";
  if (!content.includes("@")) return false;

  for (const candidate of [...targets, ...broadcastTokens]) {
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(^|\\s)@${escaped}(?=$|[\\s,，.。!！?？:：;；、)）\\]】])`, "i");
    if (pattern.test(content)) {
      return true;
    }
  }

  return false;
}
