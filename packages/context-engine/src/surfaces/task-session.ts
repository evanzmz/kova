import { TASK_PRIORITY_LABEL, TASK_STATUS_LABEL } from "@kova/protocol";
import {
  applyContextBudget,
  DEFAULT_PROMPT_BUDGET_TOKENS,
  estimateTokens,
  truncateToTokenBudget,
} from "../budgeter";
import {
  buildMcpToolGuidance,
  formatAttachmentsContextBlock,
  formatWorkingDirectoryContract,
} from "../mcp-guide";
import type { CompiledContext, ContextBlock, TaskSessionContextInput } from "../types";

/**
 * Task Session Context Compiler (V1):
 * - P0: Dedicated task-execution contract + MCP tool guidance (status updates, comments, artifacts)
 * - P1: Full task brief on first turn; user instruction every turn
 * - P2: Live task status pulse on subsequent turns + recent task comments on first turn
 */
export function compileTaskSessionContext(input: TaskSessionContextInput): CompiledContext {
  const { task } = input;
  const toolGuide = buildMcpToolGuidance("task_session", input.enabledConnectorIds);
  const cwdContract = formatWorkingDirectoryContract({
    workingDirectory: input.workingDirectory,
  });

  const systemLines = [
    input.agentName
      ? `你是「${input.agentName}」${input.agentHandle ? `(@${input.agentHandle})` : ""}，正在 Kova 任务「${task.code} · ${task.title}」(taskId: ${task.id}) 的专属执行会话中受人类负责人指派协助完成本任务。`
      : `你正在 Kova 任务「${task.code} · ${task.title}」(taskId: ${task.id}) 的专属执行会话中与用户协作。`,
  ];
  if (input.agentRole?.trim()) {
    systemLines.push(`角色定位：${input.agentRole.trim()}`);
  }
  if (cwdContract) {
    systemLines.push(cwdContract);
  }
  if (input.customSystemPrompt?.trim()) {
    systemLines.push("", "专属指令：", input.customSystemPrompt.trim());
  }
  systemLines.push(
    "执行原则：紧密围绕任务目标落地交付；完成阶段性进展后，若开启了工作区协作工具，可按需更新任务状态、添加进展评论或输出交付文件到 artifacts。",
    "协作规则：任务负责人只能是工作区真人成员，若新建或修改任务负责人时，禁止把任务分派给 AI Agent。",
    toolGuide
  );
  const systemPrompt = systemLines.join("\n");

  const blocks: ContextBlock[] = [
    {
      id: `task:${task.id}:p0-contract`,
      source: "task_session_contract",
      priority: "p0_contract",
      content: systemPrompt,
      estimatedTokens: estimateTokens(systemPrompt),
      included: true,
    },
  ];

  if (input.isFirstTurn) {
    const taskBrief = [
      "[任务上下文]",
      `编号: ${task.code} (taskId: ${task.id})`,
      `标题: ${task.title}`,
      `状态: ${TASK_STATUS_LABEL[task.status]} | 优先级: ${TASK_PRIORITY_LABEL[task.priority]}${task.dueDate ? ` | 截止日期: ${task.dueDate}` : ""}`,
      `描述: ${task.description?.trim() || "暂无详细描述"}`,
    ].join("\n");

    blocks.push({
      id: `task:${task.id}:core`,
      source: "task_core",
      priority: "p1_working",
      content: taskBrief,
      estimatedTokens: estimateTokens(taskBrief),
      included: true,
    });

    const comments = (input.recentComments ?? []).filter((c) => c.content.trim());
    if (comments.length > 0) {
      const recentSlice = comments.slice(-6);
      const commentLines = recentSlice.map(
        (c) => `- ${c.authorName}: ${truncateToTokenBudget(c.content.trim(), 160)}`
      );
      const commentBlock = `[任务近期评论 · 最近 ${recentSlice.length} 条]\n${commentLines.join("\n")}`;
      blocks.push({
        id: `task:${task.id}:p2-comments`,
        source: "task_recent_comments",
        priority: "p2_index",
        content: commentBlock,
        estimatedTokens: estimateTokens(commentBlock),
        included: true,
      });
    }
  } else {
    const pulse = `[任务实时状态] ${task.code} (${task.title}) · 状态: ${TASK_STATUS_LABEL[task.status]} | 优先级: ${TASK_PRIORITY_LABEL[task.priority]}${task.dueDate ? ` | 截止: ${task.dueDate}` : ""}`;
    blocks.push({
      id: `task:${task.id}:p2-status-pulse`,
      source: "task_status_pulse",
      priority: "p2_index",
      content: pulse,
      estimatedTokens: estimateTokens(pulse),
      included: true,
    });
  }

  const attachmentsBlock = formatAttachmentsContextBlock(input.attachments);
  if (attachmentsBlock) {
    blocks.push({
      id: `task-session:${input.sessionId}:p1-attachments`,
      source: "message_attachments",
      priority: "p1_working",
      content: attachmentsBlock,
      estimatedTokens: estimateTokens(attachmentsBlock),
      included: true,
    });
  }

  const userSection =
    input.isFirstTurn || attachmentsBlock ? `用户指令:\n${input.userContent}` : input.userContent;
  blocks.push({
    id: `task-session:${input.sessionId}:user-turn`,
    source: "user_instruction",
    priority: "p1_working",
    content: userSection,
    estimatedTokens: estimateTokens(userSection),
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
    surface: "task_session",
    systemPrompt,
    prompt,
    blocks: budgeted.blocks,
    totalEstimatedTokens: budgeted.totalEstimatedTokens,
  };
}
