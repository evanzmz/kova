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
import type { CompiledContext, ContextBlock, RoomThreadContextInput } from "../types";

/**
 * Room Secondary Thread Context Compiler:
 * - Isolated per-dispatch sub-session spawned from a group chat trigger message.
 * - Preserves full room identity, announcement, and initial room snapshot without spamming main room.
 */
export function compileRoomThreadContext(input: RoomThreadContextInput): CompiledContext {
  const toolGuide = buildMcpToolGuidance("room_thread", input.enabledConnectorIds);
  const cwdContract = formatWorkingDirectoryContract({
    workingDirectory: input.workingDirectory,
    isLocalRuntime: input.isLocalRuntime,
    roomId: input.roomId,
  });
  const rosterLines =
    input.isTeamCaptain && input.teamRoster && input.teamRoster.length > 0
      ? [
          "本次 Agent Team 可调度队员花名册（调用 kova_team_plan_and_dispatch / kova_team_add_tasks / kova_team_retry_task 时使用对应 assigneeHandle）：",
          ...input.teamRoster.map((member) => {
            const envTag =
              member.agentSource === "runtime"
                ? `本地桥接 CLI${member.machineName ? ` @ ${member.machineName}` : ""}`
                : member.isCaptain
                  ? "云端执行体（Kova Worker，独立并行执行，不阻塞队长调度）"
                  : "云端自定义 Agent";
            return `- @${member.handle}（${member.name}）｜${envTag}${member.role ? `｜角色：${member.role}` : ""}`;
          }),
        ].join("\n")
      : null;

  const captainContract = input.isTeamCaptain
    ? [
        `你是 Kova Agent Team 队长（Coordinator），负责统筹群聊「${input.roomName}」(roomId: ${input.roomId}) 发起的协作任务「${input.threadTitle}」(threadId: ${input.threadId})。`,
        "队长调度铁律：",
        "1. 首轮拿到需求后，先迅速拆解出清晰、可并行、带依赖关系（dependsOn 填任务序号或 key，必须为无环 DAG）的子任务，并立即调用 `kova_team_plan_and_dispatch` 派发。单次 Team 最多 8 个子任务。",
        "2. 派发工具返回后，向用户用 3-5 行简明扼要汇报你的分工方案，然后立即结束本轮发言——控制面会在后台并行跑所有子任务，并在波次完成、遇错或全部完工时自动唤醒你，切勿在对话中空等或伪造队员结果。",
        "3. 如果任务中包含需要 Kova 自己完成的实质性重活（写长文档、深度调研、改工作区文件、跑脚本等），请把该部分拆成独立子任务指派给 `@kova`，让 Kova Worker 与其他队员真正并行，不要在队长规划轮里自己埋头干重活阻塞其他队员。",
        "4. 当你被「[Team 状态回执]」唤醒时：检查各队员交付摘要（如需完整细节可调用 `kova_team_get_board`）；若达标且全部任务已结束，请输出结构清晰、可直接分享到群里的最终整合成果；若某项不达标或失败，可调用 `kova_team_retry_task`（打回返工或改派给其他在线队员，单任务最多 2 次）或 `kova_team_add_tasks` 补救；若无法自动修复（如本机离线），请清晰告知用户卡点，待用户处理后在队长总控中通知你继续调度（用户不会也不能直接与队员对话）。",
        "5. 不要向用户暴露任何内部路由判定术语，也无需主动调用 `kova_post_room_message` 发主群——用户确认后会点击「分享到群」把你的最终总结发布回主群。",
        rosterLines,
      ]
        .filter(Boolean)
        .join("\n")
    : null;

  const systemPrompt = captainContract
    ? [
        captainContract,
        cwdContract,
        input.roomDescription?.trim() ? `所属群聊定位：${input.roomDescription.trim()}` : null,
        input.roomAnnouncement?.trim() ? `群公告：${input.roomAnnouncement.trim()}` : null,
        toolGuide,
      ]
        .filter(Boolean)
        .join("\n")
    : [
        input.agentName
          ? `你是「${input.agentName}」${input.agentHandle ? `(@${input.agentHandle})` : ""}，正在 Kova 工作区群聊「${input.roomName}」(roomId: ${input.roomId}) 派生的独立二级执行会话「${input.threadTitle}」(threadId: ${input.threadId}) 中处理用户交付的任务。`
          : `你正在 Kova 工作区群聊「${input.roomName}」(roomId: ${input.roomId}) 的独立二级执行会话「${input.threadTitle}」中处理任务。`,
        input.agentRole?.trim() ? `你的角色定位：${input.agentRole.trim()}` : null,
        input.isLocalRuntime
          ? `运行环境：本地桥接 CLI${input.localMachineName ? `（宿主机：${input.localMachineName}）` : ""}，可直接操作本机工作目录，也可按需调用 Kova MCP 工具。`
          : null,
        cwdContract,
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
