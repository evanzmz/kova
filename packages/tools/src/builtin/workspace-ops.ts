import { callControlPlaneJson } from "../client.js";
import type { KovaToolDefinition, KovaToolResult } from "../types.js";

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

export const BUILTIN_WORKSPACE_TOOLS: readonly KovaToolDefinition[] = [
  {
    name: "kova_get_workspace_overview",
    description: "获取当前工作区的实时概览，包括群聊列表、任务状态统计、最近任务及在线运行时节点",
    category: "builtin",
    connectorId: "workspace-ops",
    inputSchema: {
      type: "object",
      properties: {},
    },
    async execute(_args, ctx) {
      const data = await callControlPlaneJson(ctx, "/api/internal/tools/workspace");
      return okJson(data);
    },
  },
  {
    name: "kova_list_rooms",
    description: "列出当前工作区的所有群聊（包含 roomId、名称、成员和消息数）",
    category: "builtin",
    connectorId: "workspace-ops",
    inputSchema: {
      type: "object",
      properties: {},
    },
    async execute(_args, ctx) {
      const data = await callControlPlaneJson(ctx, "/api/internal/tools/rooms");
      return okJson(data);
    },
  },
  {
    name: "kova_get_room_messages",
    description:
      "按需拉取指定群聊的近期聊天记录（支持传入 roomId 或群聊名称；在群聊内调用时可省略 roomId 默认查当前群）",
    category: "builtin",
    connectorId: "workspace-ops",
    inputSchema: {
      type: "object",
      properties: {
        roomId: {
          type: "string",
          description: "群聊 ID 或群聊名称（可选，群聊场景默认当前群）",
        },
        limit: {
          type: "number",
          description: "拉取最近消息条数，默认 30，最大 100",
        },
      },
    },
    async execute(args, ctx) {
      const targetRoom =
        (typeof args.roomId === "string" && args.roomId.trim()) ||
        (ctx.scopeType === "room" ? ctx.scopeId : undefined);
      if (!targetRoom) {
        return errText("请提供 roomId 或群聊名称（可先调用 kova_list_rooms 获取）");
      }
      const limit = typeof args.limit === "number" ? args.limit : 30;
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/rooms/${encodeURIComponent(targetRoom)}/messages?limit=${encodeURIComponent(String(limit))}`
      );
      return okJson(data);
    },
  },
  {
    name: "kova_post_room_message",
    description: "向当前工作区的指定群聊发送一条通知或协作汇报消息（实时同步到前端界面）",
    category: "builtin",
    connectorId: "workspace-ops",
    inputSchema: {
      type: "object",
      properties: {
        roomId: {
          type: "string",
          description: "目标群聊 ID 或群聊名称",
        },
        content: {
          type: "string",
          description: "要发送的消息正文（支持 Markdown）",
        },
        senderName: {
          type: "string",
          description: "可选，发送者显示名称（默认使用群内 Agent 或 kova）",
        },
      },
      required: ["roomId", "content"],
    },
    async execute(args, ctx) {
      const roomId = typeof args.roomId === "string" ? args.roomId.trim() : "";
      const content = typeof args.content === "string" ? args.content.trim() : "";
      if (!roomId || !content) {
        return errText("缺少必填参数 roomId 或 content");
      }
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/rooms/${encodeURIComponent(roomId)}/messages`,
        {
          method: "POST",
          body: {
            content,
            senderName: typeof args.senderName === "string" ? args.senderName : undefined,
          },
        }
      );
      return okJson(data);
    },
  },
  {
    name: "kova_list_tasks",
    description: "查询当前工作区看板上的任务列表，支持按状态、优先级和关键词筛选",
    category: "builtin",
    connectorId: "workspace-ops",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["backlog", "todo", "in_progress", "in_review", "blocked"],
          description: "按任务状态筛选（可选）",
        },
        priority: {
          type: "string",
          enum: ["urgent", "high", "medium", "low"],
          description: "按优先级筛选（可选）",
        },
        query: {
          type: "string",
          description: "按编号、标题或描述关键词模糊搜索（可选）",
        },
        limit: {
          type: "number",
          description: "返回上限，默认 50，最大 100",
        },
      },
    },
    async execute(args, ctx) {
      const qs = new URLSearchParams();
      if (typeof args.status === "string" && args.status.trim()) {
        qs.set("status", args.status.trim());
      }
      if (typeof args.priority === "string" && args.priority.trim()) {
        qs.set("priority", args.priority.trim());
      }
      if (typeof args.query === "string" && args.query.trim()) {
        qs.set("query", args.query.trim());
      }
      if (typeof args.limit === "number") {
        qs.set("limit", String(args.limit));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      const data = await callControlPlaneJson(ctx, `/api/internal/tools/tasks${suffix}`);
      return okJson(data);
    },
  },
  {
    name: "kova_get_task",
    description:
      "查询单个任务的完整详情（描述、评论、活动流、交付产物与会话列表），支持任务 ID 或编号（如 MZ-1）",
    category: "builtin",
    connectorId: "workspace-ops",
    inputSchema: {
      type: "object",
      properties: {
        taskId: {
          type: "string",
          description: "任务 ID 或编号（如 MZ-1；在任务执行会话内可省略，默认查当前任务）",
        },
      },
    },
    async execute(args, ctx) {
      const targetTask =
        (typeof args.taskId === "string" && args.taskId.trim()) || ctx.taskId || undefined;
      if (!targetTask) {
        return errText("请提供 taskId 或任务编号（如 MZ-1）");
      }
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/tasks/${encodeURIComponent(targetTask)}`
      );
      return okJson(data);
    },
  },
  {
    name: "kova_create_task",
    description:
      "在当前工作区看板上创建一个新任务并实时同步给所有在线协作者。注意：任务只能分派给工作区内的真人成员，禁止分派给任何 AI Agent（由人类负责人自行决定使用哪个 Agent 执行）。",
    category: "builtin",
    connectorId: "workspace-ops",
    inputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "任务标题（必填）",
        },
        description: {
          type: "string",
          description: "任务详细描述与验收标准（可选）",
        },
        status: {
          type: "string",
          enum: ["backlog", "todo", "in_progress", "in_review", "blocked"],
          description: "初始状态，默认 todo",
        },
        priority: {
          type: "string",
          enum: ["urgent", "high", "medium", "low"],
          description: "优先级，默认 medium",
        },
        dueDate: {
          type: "string",
          description: "截止日期（如 2026-12-31，可选）",
        },
        assigneeName: {
          type: "string",
          description:
            "真人负责人姓名或 handle（只能是当前工作区内的真人成员，禁止传入 AI Agent；可省略，默认当前发起人）",
        },
        roomId: {
          type: "string",
          description: "归属群聊 ID 或名称（可选，默认关联工作区首个群聊）",
        },
      },
      required: ["title"],
    },
    async execute(args, ctx) {
      const title = typeof args.title === "string" ? args.title.trim() : "";
      if (!title) {
        return errText("缺少必填参数 title");
      }
      const data = await callControlPlaneJson(ctx, "/api/internal/tools/tasks", {
        method: "POST",
        body: {
          title,
          description: typeof args.description === "string" ? args.description : undefined,
          status: typeof args.status === "string" ? args.status : undefined,
          priority: typeof args.priority === "string" ? args.priority : undefined,
          dueDate: typeof args.dueDate === "string" ? args.dueDate : undefined,
          assigneeName: typeof args.assigneeName === "string" ? args.assigneeName : undefined,
          roomId:
            (typeof args.roomId === "string" && args.roomId.trim()) ||
            (ctx.scopeType === "room" ? ctx.scopeId : undefined),
        },
      });
      return okJson(data);
    },
  },
  {
    name: "kova_update_task",
    description:
      "更新看板任务的标题、描述、状态、优先级、截止日期或负责人（支持传入任务 ID 或编号如 MZ-1；负责人只能改为工作区真人成员）",
    category: "builtin",
    connectorId: "workspace-ops",
    inputSchema: {
      type: "object",
      properties: {
        taskId: {
          type: "string",
          description: "任务 ID 或编号（如 MZ-1；在任务执行会话内可省略，默认当前任务）",
        },
        title: { type: "string", description: "新标题（可选）" },
        description: { type: "string", description: "新描述（可选）" },
        status: {
          type: "string",
          enum: ["backlog", "todo", "in_progress", "in_review", "blocked"],
          description: "新状态（可选）",
        },
        priority: {
          type: "string",
          enum: ["urgent", "high", "medium", "low"],
          description: "新优先级（可选）",
        },
        dueDate: { type: "string", description: "新截止日期（传空字符串可清除）" },
        assigneeName: {
          type: "string",
          description: "新真人负责人名称或 handle（仅限工作区真人成员，不可设为 AI Agent；可选）",
        },
      },
    },
    async execute(args, ctx) {
      const targetTask =
        (typeof args.taskId === "string" && args.taskId.trim()) || ctx.taskId || undefined;
      if (!targetTask) {
        return errText("请提供 taskId 或任务编号（如 MZ-1）");
      }
      const patch: Record<string, unknown> = {};
      for (const field of [
        "title",
        "description",
        "status",
        "priority",
        "dueDate",
        "assigneeName",
      ]) {
        if (typeof args[field] === "string") {
          patch[field] = args[field];
        }
      }
      if (Object.keys(patch).length === 0) {
        return errText(
          "至少需要提供一个要更新的字段（title/description/status/priority/dueDate/assigneeName）"
        );
      }
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/tasks/${encodeURIComponent(targetTask)}`,
        {
          method: "PATCH",
          body: patch,
        }
      );
      return okJson(data);
    },
  },
  {
    name: "kova_add_task_comment",
    description: "为指定任务添加一条评论或执行进展记录（支持任务 ID 或编号如 MZ-1）",
    category: "builtin",
    connectorId: "workspace-ops",
    inputSchema: {
      type: "object",
      properties: {
        taskId: {
          type: "string",
          description: "任务 ID 或编号（如 MZ-1；在任务执行会话内可省略，默认当前任务）",
        },
        content: {
          type: "string",
          description: "评论正文（必填）",
        },
        authorName: {
          type: "string",
          description: "可选，评论者显示名称（默认 kova）",
        },
      },
      required: ["content"],
    },
    async execute(args, ctx) {
      const targetTask =
        (typeof args.taskId === "string" && args.taskId.trim()) || ctx.taskId || undefined;
      const content = typeof args.content === "string" ? args.content.trim() : "";
      if (!targetTask || !content) {
        return errText("缺少必填参数 taskId 或 content");
      }
      const data = await callControlPlaneJson(
        ctx,
        `/api/internal/tools/tasks/${encodeURIComponent(targetTask)}/comments`,
        {
          method: "POST",
          body: {
            content,
            authorName: typeof args.authorName === "string" ? args.authorName : undefined,
          },
        }
      );
      return okJson(data);
    },
  },
];
