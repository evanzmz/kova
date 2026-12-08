import type {
  ContextBlock,
  ContextBudgetPolicy,
  ContextMessageItem,
  ContextPriority,
} from "./types";

const PRIORITY_WEIGHT: Record<ContextPriority, number> = {
  p0_contract: 0,
  p1_working: 1,
  p2_index: 2,
  p3_optional: 3,
};

export const DEFAULT_PROMPT_BUDGET_TOKENS = 6000;
const DEFAULT_RECENT_WINDOW_TOKENS = 1800;
const DEFAULT_MAX_RECENT_MESSAGES = 8;
const DEFAULT_SUMMARY_MAX_TOKENS = 600;

/**
 * Rough deterministic token estimator (fast and zero-dependency; replace with exact tokenizer anytime).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3);
}

/**
 * Truncates text cleanly to roughly fit a target token budget.
 */
export function truncateToTokenBudget(text: string, maxTokens: number): string {
  if (!text || maxTokens <= 0) return "";
  if (estimateTokens(text) <= maxTokens) return text;
  const maxChars = Math.max(24, maxTokens * 3 - 12);
  return `${text.slice(0, maxChars).trimEnd()}…`;
}

function collapseOneLine(text: string, maxChars = 110): string {
  const single = text.replace(/\s+/g, " ").trim();
  if (single.length <= maxChars) return single;
  return `${single.slice(0, maxChars - 1).trimEnd()}…`;
}

export interface CompactedMessageWindow {
  /** Compact rolling summary of older messages that exceeded the verbatim window. */
  rollingSummary?: string;
  /** Verbatim recent message transcript within the working budget. */
  recentWindow?: string;
  summarizedCount: number;
  keptCount: number;
}

/**
 * Compacts a chronological message list (oldest -> newest) into:
 * 1. A verbatim recent window (bounded by `maxRecentMessages` and `recentWindowMaxTokens`)
 * 2. A deterministic rolling summary digest for older overflow messages (`summaryMaxTokens`)
 */
export function compactMessageWindow(
  messages: ContextMessageItem[],
  policy?: ContextBudgetPolicy
): CompactedMessageWindow {
  const valid = messages.filter((m) => m.content.trim().length > 0);
  if (valid.length === 0) {
    return { summarizedCount: 0, keptCount: 0 };
  }

  const maxRecent = Math.max(1, policy?.maxRecentMessages ?? DEFAULT_MAX_RECENT_MESSAGES);
  const recentBudget = Math.max(200, policy?.recentWindowMaxTokens ?? DEFAULT_RECENT_WINDOW_TOKENS);
  const summaryBudget = Math.max(120, policy?.summaryMaxTokens ?? DEFAULT_SUMMARY_MAX_TOKENS);

  const kept: ContextMessageItem[] = [];
  let usedRecentTokens = 0;

  for (let i = valid.length - 1; i >= 0; i -= 1) {
    const msg = valid[i];
    const line = `${msg.senderName}: ${msg.content.trim()}`;
    const lineTokens = estimateTokens(line);

    if (kept.length >= maxRecent) break;
    if (kept.length > 0 && usedRecentTokens + lineTokens > recentBudget) break;

    kept.unshift(msg);
    usedRecentTokens += lineTokens;
  }

  const overflowCount = valid.length - kept.length;
  const overflow = valid.slice(0, overflowCount);

  let rollingSummary: string | undefined;
  if (overflow.length > 0) {
    const header = `[历史消息滚动摘要 · 折叠 ${overflow.length} 条较早讨论]`;
    const bullets: string[] = [];
    let summaryTokens = estimateTokens(header);

    // Keep oldest anchor + most recent overflow items within summaryBudget
    for (const msg of overflow) {
      const bullet = `- ${msg.senderName}: ${collapseOneLine(msg.content, 96)}`;
      const t = estimateTokens(bullet);
      if (summaryTokens + t > summaryBudget) {
        const remaining = overflow.length - bullets.length;
        if (remaining > 0) {
          bullets.push(
            `- …（另有 ${remaining} 条历史消息，如需完整上下文请调用 kova_get_room_messages）`
          );
        }
        break;
      }
      bullets.push(bullet);
      summaryTokens += t;
    }

    rollingSummary = [header, ...bullets].join("\n");
  }

  const recentWindow =
    kept.length > 0
      ? kept
          .map((m) => {
            const safeBody = truncateToTokenBudget(m.content.trim(), Math.min(600, recentBudget));
            return `${m.senderName}: ${safeBody}`;
          })
          .join("\n")
      : undefined;

  return {
    rollingSummary,
    recentWindow,
    summarizedCount: overflow.length,
    keptCount: kept.length,
  };
}

/**
 * Applies token budgeting over candidate blocks, preserving higher-priority tiers first
 * (`p0_contract` -> `p1_working` -> `p2_index` -> `p3_optional`) while keeping original block order.
 */
export function applyContextBudget(
  blocks: ContextBlock[],
  policy?: ContextBudgetPolicy
): { blocks: ContextBlock[]; totalEstimatedTokens: number } {
  const maxTokens = policy?.maxTokens;
  if (!maxTokens || maxTokens <= 0) {
    const total = blocks.filter((b) => b.included).reduce((sum, b) => sum + b.estimatedTokens, 0);
    return { blocks, totalEstimatedTokens: total };
  }

  const rankedIndices = blocks
    .map((block, index) => ({ block, index }))
    .sort((a, b) => PRIORITY_WEIGHT[a.block.priority] - PRIORITY_WEIGHT[b.block.priority]);

  let used = 0;
  const result = blocks.map((b) => ({ ...b }));

  for (const { index } of rankedIndices) {
    const item = result[index];
    if (!item.included) continue;

    if (
      item.priority === "p0_contract" ||
      item.priority === "p1_working" ||
      used + item.estimatedTokens <= maxTokens
    ) {
      used += item.estimatedTokens;
    } else {
      item.included = false;
      item.droppedReason = `exceeded_budget(${maxTokens})`;
    }
  }

  return { blocks: result, totalEstimatedTokens: used };
}
