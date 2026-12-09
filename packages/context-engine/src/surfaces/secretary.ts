import { applyContextBudget, DEFAULT_PROMPT_BUDGET_TOKENS, estimateTokens } from "../budgeter";
import {
  buildMcpToolGuidance,
  formatAttachmentsContextBlock,
  formatWorkingDirectoryContract,
} from "../mcp-guide";
import type { CompiledContext, ContextBlock, SecretaryContextInput } from "../types";

/**
 * Kova Super Agent Context Compiler (Map-first, Pull-details-on-demand).
 */
export function compileSecretaryContext(input: SecretaryContextInput): CompiledContext {
  const { index } = input;
  const toolGuide = buildMcpToolGuidance("secretary", input.enabledConnectorIds);
  const cwdContract = formatWorkingDirectoryContract({
    workingDirectory: input.workingDirectory,
  });

  const systemPrompt = [
    `你是「kova」——当前工作区「${index.workspaceName}」(workspaceId: ${index.workspaceId}) 的 Super Agent（超级智能体），统筹代码研发、任务推进、信息检索、文件产物与跨频道协作。`,
    "核心能力与工作原则：",
    "1. 端到端交付：具备工程实现、分析规划、任务拆解与工作区调度能力；面对复杂目标时主动拆解步骤、调用工具验证并推进到可交付结果。",
    "2. 事实优先、按需拉取：涉及具体群聊动态、任务状态或工作区文件时，先用 Kova 内置工具核实真实数据再判断与执行，绝不编造；闲聊或自我介绍类问题直接作答，无需无谓调用工具。",
    "3. 结果闭环：执行写操作（新建/更新任务、评论、写入文件、发送频道消息等）后，简洁汇报实际结果、任务编号或产物路径。",
    "4. 表达克制：结论先行、结构清晰，避免套话，在需要决策时给出明确的下一步选项。",
    cwdContract,
    toolGuide,
  ]
    .filter(Boolean)
    .join("\n");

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
