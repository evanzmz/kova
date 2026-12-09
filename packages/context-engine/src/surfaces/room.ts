import {
  applyContextBudget,
  compactMessageWindow,
  DEFAULT_PROMPT_BUDGET_TOKENS,
  estimateTokens,
} from "../budgeter";
import {
  buildMcpToolGuidance,
  formatAttachmentsContextBlock,
  formatWorkingDirectoryContract,
} from "../mcp-guide";
import type { CompiledContext, ContextBlock, RoomContextInput } from "../types";

/**
 * Room Context Compiler (V1):
 * - P0: Room collaboration contract + enabled Kova MCP pull-tool guidance
 * - P2: Rolling summary of older unseen messages when group chat overflowed the working window
 * - P1: Recent unseen room messages window + current user turn
 */
export function compileRoomContext(input: RoomContextInput): CompiledContext {
  const toolGuide = buildMcpToolGuidance("room", input.enabledConnectorIds);
  const cwdContract = formatWorkingDirectoryContract({
    workingDirectory: input.workingDirectory,
    isLocalRuntime: input.isLocalRuntime,
    roomId: input.roomId,
  });
  const systemPrompt = [
    input.agentName
      ? `你是「${input.agentName}」${input.agentHandle ? `(@${input.agentHandle})` : ""}，正在 Kova 工作区群聊「${input.roomName}」(roomId: ${input.roomId}) 中参与多人实时协作。`
      : `你正在 Kova 工作区群聊「${input.roomName}」(roomId: ${input.roomId}) 中参与多人实时协作。`,
    input.agentRole?.trim() ? `你的角色定位：${input.agentRole.trim()}` : null,
    input.isLocalRuntime
      ? `运行环境：本地桥接 CLI${input.localMachineName ? `（宿主机：${input.localMachineName}）` : ""}，可直接操作本机工作目录，也可按需调用 Kova MCP 工具。`
      : null,
    cwdContract,
    input.roomDescription?.trim() ? `群聊定位：${input.roomDescription.trim()}` : null,
    input.roomAnnouncement?.trim() ? `群公告：${input.roomAnnouncement.trim()}` : null,
    input.customSystemPrompt?.trim() ? `专属指令：\n${input.customSystemPrompt.trim()}` : null,
    "协作要求：回答简洁直给、紧扣群内讨论；涉及历史消息、任务看板或文件时主动按需调用工具核实。",
    toolGuide,
  ]
    .filter(Boolean)
    .join("\n");

  const blocks: ContextBlock[] = [
    {
      id: `room:${input.roomId}:p0-contract`,
      source: "room_contract",
      priority: "p0_contract",
      content: systemPrompt,
      estimatedTokens: estimateTokens(systemPrompt),
      included: true,
    },
  ];

  const compacted = compactMessageWindow(input.recentMessages ?? [], input.budget);
  if (compacted.rollingSummary) {
    blocks.push({
      id: `room:${input.roomId}:p2-rolling-summary`,
      source: "room_rolling_summary",
      priority: "p2_index",
      content: compacted.rollingSummary,
      estimatedTokens: estimateTokens(compacted.rollingSummary),
      included: true,
    });
  }

  if (compacted.recentWindow) {
    const windowText = `[群聊近期讨论 · 共 ${compacted.keptCount} 条]\n${compacted.recentWindow}`;
    blocks.push({
      id: `room:${input.roomId}:p1-recent-window`,
      source: "room_recent_window",
      priority: "p1_working",
      content: windowText,
      estimatedTokens: estimateTokens(windowText),
      included: true,
    });
  }

  const attachmentsBlock = formatAttachmentsContextBlock(input.attachments);
  if (attachmentsBlock) {
    blocks.push({
      id: `room:${input.roomId}:p1-attachments`,
      source: "message_attachments",
      priority: "p1_working",
      content: attachmentsBlock,
      estimatedTokens: estimateTokens(attachmentsBlock),
      included: true,
    });
  }

  const hasPriorContext = Boolean(
    compacted.rollingSummary || compacted.recentWindow || attachmentsBlock
  );
  const userTurnContent = hasPriorContext ? `[当前消息]\n${input.userContent}` : input.userContent;

  blocks.push({
    id: `room:${input.roomId}:user-turn`,
    source: "room_message",
    priority: "p1_working",
    content: userTurnContent,
    estimatedTokens: estimateTokens(userTurnContent),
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
    surface: "room",
    systemPrompt,
    prompt,
    blocks: budgeted.blocks,
    totalEstimatedTokens: budgeted.totalEstimatedTokens,
  };
}
