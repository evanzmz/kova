import { applyContextBudget, DEFAULT_PROMPT_BUDGET_TOKENS, estimateTokens } from "../budgeter";
import {
  buildMcpToolGuidance,
  formatAttachmentsContextBlock,
  formatWorkingDirectoryContract,
} from "../mcp-guide";
import type { CompiledContext, ContextBlock, RoomTeamTaskContextInput } from "../types";

/**
 * Room Agent Team Worker Task Context Compiler:
 * - Isolated per-subtask execution context dispatched by the Kova Team Captain.
 * - Injects original user goal, exact subtask brief, and upstream dependency deliverables.
 * - Never includes `team-captain` tools (preventing recursive sub-team spawning).
 */
export function compileRoomTeamTaskContext(input: RoomTeamTaskContextInput): CompiledContext {
  const sanitizedConnectors = input.enabledConnectorIds
    ? input.enabledConnectorIds.filter((id) => id !== "team-captain")
    : input.enabledConnectorIds;
  const toolGuide = buildMcpToolGuidance("room_team_task", sanitizedConnectors);
  const cwdContract = formatWorkingDirectoryContract({
    workingDirectory: input.workingDirectory,
    isLocalRuntime: input.isLocalRuntime,
    roomId: input.roomId,
  });

  const systemPrompt = [
    `你是「${input.agentName}」(@${input.agentHandle})，正在 Kova 群聊「${input.roomName}」的 Agent Team「${input.threadTitle}」中作为协作队员，独立执行子任务 T${input.taskSeq}「${input.taskTitle}」。`,
    input.agentRole?.trim() ? `你的角色定位：${input.agentRole.trim()}` : null,
    input.isLocalRuntime
      ? `运行环境：本地桥接 CLI${input.localMachineName ? `（宿主机：${input.localMachineName}）` : ""}，可直接读写本机项目代码并执行命令。`
      : "运行环境：云端 Harness 沙箱，可读写工作区共享文件与交付产物。",
    cwdContract,
    input.roomDescription?.trim() ? `所属群聊定位：${input.roomDescription.trim()}` : null,
    input.roomAnnouncement?.trim() ? `群公告：${input.roomAnnouncement.trim()}` : null,
    input.customSystemPrompt?.trim() ? `专属指令：\n${input.customSystemPrompt.trim()}` : null,
    "队员交付要求：",
    "1. 专注高质量完成队长分配给你的当前子任务，不要越权代做其他队员负责的部分。",
    "2. 完成后直接给出结构清晰的结论（关键改动/发现、验证结果、产出的文件路径或遗留风险），系统会自动把你的交付回传给队长和下游依赖队员。",
    "3. 无需手动发群聊消息通知，由队长最终统一验收整合。",
    toolGuide,
  ]
    .filter(Boolean)
    .join("\n");

  const blocks: ContextBlock[] = [
    {
      id: `room-team-task:${input.taskId}:p0-contract`,
      source: "room_team_task_contract",
      priority: "p0_contract",
      content: systemPrompt,
      estimatedTokens: estimateTokens(systemPrompt),
      included: true,
    },
  ];

  if (input.isFirstTurn) {
    const goalBlock = [
      `[本次 Agent Team 总体目标]`,
      input.originalUserGoal,
      "",
      `[分配给你的子任务 T${input.taskSeq}：${input.taskTitle}]`,
      input.taskBrief,
    ].join("\n");

    blocks.push({
      id: `room-team-task:${input.taskId}:p1-brief`,
      source: "team_task_brief",
      priority: "p1_working",
      content: goalBlock,
      estimatedTokens: estimateTokens(goalBlock),
      included: true,
    });

    if (input.upstreamDeliverables && input.upstreamDeliverables.length > 0) {
      const depLines = ["[前置依赖子任务交付成果（供你接力复用）]"];
      for (const dep of input.upstreamDeliverables) {
        depLines.push(
          `\n### T${dep.seq}「${dep.title}」— 负责人：${dep.assigneeName} (@${dep.assigneeHandle}) · 状态：${dep.status}`,
          dep.resultSummary || "（无文本摘要）"
        );
        if (dep.artifactPaths && dep.artifactPaths.length > 0) {
          depLines.push(`关联产物路径：${dep.artifactPaths.join(", ")}`);
        }
      }
      const depText = depLines.join("\n");
      blocks.push({
        id: `room-team-task:${input.taskId}:p1-dependencies`,
        source: "team_upstream_deliverables",
        priority: "p1_working",
        content: depText,
        estimatedTokens: estimateTokens(depText),
        included: true,
      });
    }
  }

  const attachmentsBlock = formatAttachmentsContextBlock(input.attachments);
  if (attachmentsBlock) {
    blocks.push({
      id: `room-team-task:${input.taskId}:p1-attachments`,
      source: "message_attachments",
      priority: "p1_working",
      content: attachmentsBlock,
      estimatedTokens: estimateTokens(attachmentsBlock),
      included: true,
    });
  }

  if (!input.isFirstTurn || input.userContent.trim()) {
    blocks.push({
      id: `room-team-task:${input.taskId}:turn-input`,
      source: "room_team_task_message",
      priority: "p1_working",
      content: input.userContent,
      estimatedTokens: estimateTokens(input.userContent),
      included: true,
    });
  }

  const budgeted = applyContextBudget(blocks, {
    maxTokens: input.budget?.maxTokens ?? DEFAULT_PROMPT_BUDGET_TOKENS,
    ...input.budget,
  });

  const prompt = budgeted.blocks
    .filter((b) => b.included && b.priority !== "p0_contract")
    .map((b) => b.content)
    .join("\n\n");

  return {
    surface: "room_team_task",
    systemPrompt,
    prompt,
    blocks: budgeted.blocks,
    totalEstimatedTokens: budgeted.totalEstimatedTokens,
  };
}
