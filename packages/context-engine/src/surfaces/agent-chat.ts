import { applyContextBudget, DEFAULT_PROMPT_BUDGET_TOKENS, estimateTokens } from "../budgeter";
import {
  buildMcpToolGuidance,
  formatAttachmentsContextBlock,
  formatWorkingDirectoryContract,
} from "../mcp-guide";
import type { AgentChatContextInput, CompiledContext, ContextBlock } from "../types";

/**
 * Direct 1-on-1 Agent Chat Context Compiler (custom workspace agents & bridged local CLIs).
 */
export function compileAgentChatContext(input: AgentChatContextInput): CompiledContext {
  const toolGuide = buildMcpToolGuidance("agent_chat", input.enabledConnectorIds);
  const cwdContract = formatWorkingDirectoryContract({
    workingDirectory: input.workingDirectory,
    isLocalRuntime: input.isLocalRuntime,
  });

  const identityLines: string[] = [
    `你是「${input.agentName}」(@${input.agentHandle})，正在工作区「${input.workspaceName}」(workspaceId: ${input.workspaceId}) 中与用户进行一对一直连对话。`,
  ];

  if (input.agentRole?.trim()) {
    identityLines.push(`角色定位：${input.agentRole.trim()}`);
  }

  if (input.isLocalRuntime) {
    identityLines.push(
      `运行环境：本地桥接 CLI${input.localMachineName ? `（宿主机：${input.localMachineName}）` : ""}，你可以直接操作本机工作目录，也可按需调用 Kova MCP 工具访问工作区任务与群聊。`
    );
  }

  if (cwdContract) {
    identityLines.push(cwdContract);
  }

  if (input.customSystemPrompt?.trim()) {
    identityLines.push("", "专属指令：", input.customSystemPrompt.trim());
  }

  identityLines.push("", toolGuide);
  const systemPrompt = identityLines.join("\n");

  const blocks: ContextBlock[] = [
    {
      id: `agent-chat:${input.targetKey}:p0-contract`,
      source: "agent_chat_contract",
      priority: "p0_contract",
      content: systemPrompt,
      estimatedTokens: estimateTokens(systemPrompt),
      included: true,
    },
    {
      id: `agent-chat:${input.targetKey}:user-turn`,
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
      id: `agent-chat:${input.targetKey}:p1-attachments`,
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

  const promptParts = [attachmentsBlock, input.userContent].filter(Boolean);
  const prompt = promptParts.join("\n\n");

  return {
    surface: "agent_chat",
    systemPrompt,
    prompt,
    blocks: budgeted.blocks,
    totalEstimatedTokens: budgeted.totalEstimatedTokens,
  };
}
