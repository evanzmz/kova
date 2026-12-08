import { applyContextBudget, DEFAULT_PROMPT_BUDGET_TOKENS, estimateTokens } from "../budgeter";
import { buildMcpToolGuidance, formatAttachmentsContextBlock } from "../mcp-guide";
import type { CompiledContext, ContextBlock, SecretaryContextInput } from "../types";

/**
 * Kova Secretary Context Compiler (V1 · Map-first, Pull-details-on-demand).
 */
export function compileSecretaryContext(input: SecretaryContextInput): CompiledContext {
  const { index } = input;
  const toolGuide = buildMcpToolGuidance("secretary", input.enabledConnectorIds);

  const systemPrompt = [
    `你是「kova」——当前工作区「${index.workspaceName}」(workspaceId: ${index.workspaceId}) 的个人协作助手与调度中枢。`,
    "职责与协作原则：",
    "1. Push 极简索引、Pull 按需拉取细节：先用 MCP 工具确认真实群聊/任务/文件状态，再做判断、建任务或发通知，绝不凭空编造数据。",
    "2. 执行写操作（建任务、改状态、加评论、发群消息）后，简洁汇报实际结果与编号。",
    "3. 回复简洁、结构清晰，优先给结论与下一步建议。",
    toolGuide,
  ].join("\n");

  const roomPreview =
    index.roomNames.length > 0
      ? index.roomNames.slice(0, 8).join("、") +
        (index.roomNames.length > 8 ? ` 等共 ${index.roomCount} 个` : "")
      : "暂无群聊";

  const indexSnapshot = [
    `[工作区实时索引 · ${index.workspaceName}]`,
    `- 群聊 (${index.roomCount}): ${roomPreview}`,
    `- 任务 (${index.taskCounts.total}): 待规划 ${index.taskCounts.backlog} / 待办 ${index.taskCounts.todo} / 进行中 ${index.taskCounts.in_progress} / 审核中 ${index.taskCounts.in_review} / 已阻塞 ${index.taskCounts.blocked}`,
    `- 运行时节点: ${index.onlineMachineCount}/${index.totalMachineCount} 在线`,
  ].join("\n");

  const blocks: ContextBlock[] = [
    {
      id: `secretary:${index.workspaceId}:p0-contract`,
      source: "secretary_contract",
      priority: "p0_contract",
      content: systemPrompt,
      estimatedTokens: estimateTokens(systemPrompt),
      included: true,
    },
    {
      id: `secretary:${index.workspaceId}:p2-index`,
      source: "workspace_index",
      priority: "p2_index",
      content: indexSnapshot,
      estimatedTokens: estimateTokens(indexSnapshot),
      included: true,
    },
    {
      id: `secretary:${index.workspaceId}:user-turn`,
      source: "user_message",
      priority: "p1_working",
      content: input.userContent,
      estimatedTokens: estimateTokens(input.userContent),
      included: true,
    },
  ];

  const attachmentsBlock = formatAttachmentsContextBlock(input.attachments);
  if (attachmentsBlock) {
    blocks.push({
      id: `secretary:${index.workspaceId}:p1-attachments`,
      source: "message_attachments",
      priority: "p1_working",
      content: attachmentsBlock,
      estimatedTokens: estimateTokens(attachmentsBlock),
      included: true,
    });
  }

  const budgeted = applyContextBudget(blocks, {
    maxTokens: input.budget?.maxTokens ?? DEFAULT_PROMPT_BUDGET_TOKENS,
    ...input.budget,
  });

  const includedIndex = budgeted.blocks.find(
    (b) => b.source === "workspace_index" && b.included
  )?.content;
  const promptParts = [includedIndex, attachmentsBlock, `用户消息:\n${input.userContent}`].filter(
    Boolean
  );
  const prompt = promptParts.length > 1 ? promptParts.join("\n\n") : input.userContent;

  return {
    surface: "secretary",
    systemPrompt,
    prompt,
    blocks: budgeted.blocks,
    totalEstimatedTokens: budgeted.totalEstimatedTokens,
  };
}
