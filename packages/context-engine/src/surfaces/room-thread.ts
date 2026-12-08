import {
  applyContextBudget,
  compactMessageWindow,
  DEFAULT_PROMPT_BUDGET_TOKENS,
  estimateTokens,
} from "../budgeter";
import { buildMcpToolGuidance, formatAttachmentsContextBlock } from "../mcp-guide";
import type { CompiledContext, ContextBlock, RoomThreadContextInput } from "../types";

/**
 * Room Secondary Thread Context Compiler:
 * - Isolated per-dispatch sub-session spawned from a group chat trigger message.
 * - Preserves full room identity, announcement, and initial room snapshot without spamming main room.
 */
export function compileRoomThreadContext(input: RoomThreadContextInput): CompiledContext {
  const toolGuide = buildMcpToolGuidance("room_thread", input.enabledConnectorIds);
  const systemPrompt = [
    input.agentName
      ? `你是「${input.agentName}」${input.agentHandle ? `(@${input.agentHandle})` : ""}，正在 Kova 工作区群聊「${input.roomName}」(roomId: ${input.roomId}) 派生的独立二级执行会话「${input.threadTitle}」(threadId: ${input.threadId}) 中处理用户交付的任务。`
      : `你正在 Kova 工作区群聊「${input.roomName}」(roomId: ${input.roomId}) 的独立二级执行会话「${input.threadTitle}」中处理任务。`,
    input.agentRole?.trim() ? `你的角色定位：${input.agentRole.trim()}` : null,
    input.isLocalRuntime
      ? `运行环境：本地桥接 CLI${input.localMachineName ? `（宿主机：${input.localMachineName}）` : ""}，可直接操作本机工作目录，也可按需调用 Kova MCP 工具。`
      : null,
    input.roomDescription?.trim() ? `所属群聊定位：${input.roomDescription.trim()}` : null,
    input.roomAnnouncement?.trim() ? `群公告：${input.roomAnnouncement.trim()}` : null,
    input.customSystemPrompt?.trim() ? `专属指令：\n${input.customSystemPrompt.trim()}` : null,
    "协作要求：当前处于独立二级执行会话，你可以充分分析、调用工具并给出清晰完整的结论；无需主动发群通知，用户确认后会由系统整理并分享结论回主群。",
    toolGuide,
  ]
    .filter(Boolean)
    .join("\n");

  const blocks: ContextBlock[] = [
    {
      id: `room-thread:${input.threadId}:p0-contract`,
      source: "room_thread_contract",
      priority: "p0_contract",
      content: systemPrompt,
      estimatedTokens: estimateTokens(systemPrompt),
      included: true,
    },
  ];

  if (
    input.isFirstTurn &&
    input.roomBackgroundMessages &&
    input.roomBackgroundMessages.length > 0
  ) {
    const compacted = compactMessageWindow(input.roomBackgroundMessages, input.budget);
    if (compacted.rollingSummary) {
      blocks.push({
        id: `room-thread:${input.threadId}:p2-room-summary`,
        source: "room_background_summary",
        priority: "p2_index",
        content: compacted.rollingSummary,
        estimatedTokens: estimateTokens(compacted.rollingSummary),
        included: true,
      });
    }
    if (compacted.recentWindow) {
      const windowText = `[触发前群聊背景 · 共 ${compacted.keptCount} 条]\n${compacted.recentWindow}`;
      blocks.push({
        id: `room-thread:${input.threadId}:p2-room-window`,
        source: "room_background_window",
        priority: "p2_index",
        content: windowText,
        estimatedTokens: estimateTokens(windowText),
        included: true,
      });
    }
  }

  const attachmentsBlock = formatAttachmentsContextBlock(input.attachments);
  if (attachmentsBlock) {
    blocks.push({
      id: `room-thread:${input.threadId}:p1-attachments`,
      source: "message_attachments",
      priority: "p1_working",
      content: attachmentsBlock,
      estimatedTokens: estimateTokens(attachmentsBlock),
      included: true,
    });
  }

  blocks.push({
    id: `room-thread:${input.threadId}:user-turn`,
    source: "room_thread_message",
    priority: "p1_working",
    content: input.userContent,
    estimatedTokens: estimateTokens(input.userContent),
    included: true,
  });

  const budgeted = applyContextBudget(blocks, {
    maxTokens: input.budget?.maxTokens ?? DEFAULT_PROMPT_BUDGET_TOKENS,
    ...input.budget,
  });

  const prompt = budgeted.blocks
    .filter((b) => b.included && b.priority !== "p0_contract")
    .map((b) => b.content)
    .join("\n\n");

  return {
    surface: "room_thread",
    systemPrompt,
    prompt,
    blocks: budgeted.blocks,
    totalEstimatedTokens: budgeted.totalEstimatedTokens,
  };
}
