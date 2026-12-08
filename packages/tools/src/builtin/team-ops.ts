import { callControlPlaneJson } from "../client.js";
import type { KovaToolContext, KovaToolDefinition, KovaToolResult } from "../types.js";

function okJson(data: unknown): KovaToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}

function errText(message: string): KovaToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

function resolveCaptainThreadId(ctx: KovaToolContext): string | null {
  if (ctx.scopeType === "room_thread" && ctx.scopeId?.trim()) {
    return ctx.scopeId.trim();
  }
  return null;
}

const TASK_SPEC_ITEM_SCHEMA = {
  type: "object" as const,
  properties: {
    key: {
      type: "string" as const,
      description: "可选，本批次内的任务别名（如 T1 / T2 / backend），供 dependsOn 引用",
    },
    title: {
      type: "string" as const,
      description: "简短清晰的子任务标题（6-24字）",
    },
    brief: {
      type: "string" as const,
      description: "交给该队员的详细任务书（目标、约束、交付要求）",
    },
    assigneeHandle: {
      type: "string" as const,
      description: "执行该子任务的队员 handle（来自花名册，如 codex / claude / kova）",
    },
    dependsOn: {
      type: "array" as const,
      description: "前置依赖的任务 key、序号（如 T1）或任务 ID 列表；无依赖传空数组",
      items: { type: "string" as const },
    },
  },
  required: ["title", "brief", "assigneeHandle"] as const,
};

export const BUILTIN_TEAM_TOOLS: readonly KovaToolDefinition[] = [
  {
    name: "kova_team_plan_and_dispatch",
    description:
      "以 Agent Team 队长身份提交任务拆解计划（支持 DAG 前置依赖），控制面将立刻并行派发所有无前置依赖的首波子任务执行",
    category: "builtin",
    connectorId: "team-captain",
    optInOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "可选，一句话概括整体协作策略",
        },
        tasks: {
          type: "array",
          description: "拆解出的子任务列表（1-8 项，必须为无环 DAG）",
          items: TASK_SPEC_ITEM_SCHEMA,
        },
      },
      required: ["tasks"],
    },
    async execute(args, ctx) {
      const threadId = resolveCaptainThreadId(ctx);
      if (!threadId) {
        return errText("kova_team_plan_and_dispatch 仅可在 Agent Team 队长会话中调用");
      }
      if (!Array.isArray(args.tasks) || args.tasks.length === 0) {
        return errText("tasks 必须为非空数组");
      }
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/team/${encodeURIComponent(threadId)}/plan`,
        {
          method: "POST",
          body: {
            summary: typeof args.summary === "string" ? args.summary : undefined,
            tasks: args.tasks,
          },
        }
      );
      return okJson(data);
    },
  },
  {
    name: "kova_team_add_tasks",
    description: "在运行中途向当前 Agent Team 追加新的子任务，并立刻派发依赖已满足的新任务",
    category: "builtin",
    connectorId: "team-captain",
    optInOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          description: "待追加的子任务列表（dependsOn 可引用已有任务 ID 或 T1/T2）",
          items: TASK_SPEC_ITEM_SCHEMA,
        },
      },
      required: ["tasks"],
    },
    async execute(args, ctx) {
      const threadId = resolveCaptainThreadId(ctx);
      if (!threadId) {
        return errText("kova_team_add_tasks 仅可在 Agent Team 队长会话中调用");
      }
      if (!Array.isArray(args.tasks) || args.tasks.length === 0) {
        return errText("tasks 必须为非空数组");
      }
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/team/${encodeURIComponent(threadId)}/tasks`,
        {
          method: "POST",
          body: { tasks: args.tasks },
        }
      );
      return okJson(data);
    },
  },
  {
    name: "kova_team_retry_task",
    description:
      "对失败、被阻塞或验收不达标的子任务发起重试/打回返工，可选改派给群里其他在线队员（单任务最多 2 次自动返工）",
    category: "builtin",
    connectorId: "team-captain",
    optInOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        taskId: {
          type: "string",
          description: "目标子任务 ID 或序号（如 rtt-xxxx 或 T1）",
        },
        feedback: {
          type: "string",
          description: "打回修改意见或补充指令（可选）",
        },
        reassignHandle: {
          type: "string",
          description: "可选，若原队员离线或不合适，可改派给花名册中的其他队员 handle",
        },
      },
      required: ["taskId"],
    },
    async execute(args, ctx) {
      const threadId = resolveCaptainThreadId(ctx);
      if (!threadId) {
        return errText("kova_team_retry_task 仅可在 Agent Team 队长会话中调用");
      }
      const taskId = typeof args.taskId === "string" ? args.taskId.trim() : "";
      if (!taskId) {
        return errText("缺少必填参数 taskId");
      }
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/team/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(taskId)}/retry`,
        {
          method: "POST",
          body: {
            feedback: typeof args.feedback === "string" ? args.feedback : undefined,
            reassignHandle:
              typeof args.reassignHandle === "string" ? args.reassignHandle : undefined,
          },
        }
      );
      return okJson(data);
    },
  },
  {
    name: "kova_team_cancel_task",
    description: "取消当前 Agent Team 中不再需要的某个子任务",
    category: "builtin",
    connectorId: "team-captain",
    optInOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        taskId: {
          type: "string",
          description: "目标子任务 ID 或序号（如 rtt-xxxx 或 T1）",
        },
        reason: {
          type: "string",
          description: "取消原因（可选）",
        },
      },
      required: ["taskId"],
    },
    async execute(args, ctx) {
      const threadId = resolveCaptainThreadId(ctx);
      if (!threadId) {
        return errText("kova_team_cancel_task 仅可在 Agent Team 队长会话中调用");
      }
      const taskId = typeof args.taskId === "string" ? args.taskId.trim() : "";
      if (!taskId) {
        return errText("缺少必填参数 taskId");
      }
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/team/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(taskId)}/cancel`,
        {
          method: "POST",
          body: {
            reason: typeof args.reason === "string" ? args.reason : undefined,
          },
        }
      );
      return okJson(data);
    },
  },
  {
    name: "kova_team_get_board",
    description:
      "查询当前 Agent Team 任务板的实时状态、各子任务交付摘要；传入 taskId 或 includeFullOutput=true 可拉取完整执行输出",
    category: "builtin",
    connectorId: "team-captain",
    optInOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        taskId: {
          type: "string",
          description: "可选，仅查询指定子任务（支持任务 ID 或 T1）",
        },
        includeFullOutput: {
          type: "boolean",
          description: "是否附带子任务的完整最终输出正文（默认 false）",
        },
      },
    },
    async execute(args, ctx) {
      const threadId = resolveCaptainThreadId(ctx);
      if (!threadId) {
        return errText("kova_team_get_board 仅可在 Agent Team 队长会话中调用");
      }
      const qs = new URLSearchParams();
      if (typeof args.taskId === "string" && args.taskId.trim()) {
        qs.set("taskId", args.taskId.trim());
      }
      if (args.includeFullOutput === true) {
        qs.set("includeFullOutput", "1");
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/team/${encodeURIComponent(threadId)}/board${suffix}`
      );
      return okJson(data);
    },
  },
];
