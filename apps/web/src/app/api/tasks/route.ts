import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { createTaskRecord } from "@/server/domains/tasks/repo";
import {
  requireAuthContext,
  requireRoomAccess,
  requireWorkspacePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import type { TaskPriority, TaskStatus } from "@/types/workbench";

const VALID_STATUSES = new Set<TaskStatus>([
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
]);

const VALID_PRIORITIES = new Set<TaskPriority>(["urgent", "high", "medium", "low"]);

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as {
      workspaceId?: string;
      roomId?: string;
      title?: string;
      description?: string;
      status?: TaskStatus;
      priority?: TaskPriority;
      dueDate?: string;
      assigneeUserId?: string;
      assigneeName?: string;
    };

    const workspaceId = body.workspaceId?.trim();
    const roomId = body.roomId?.trim() ?? "";
    const title = body.title?.trim();

    if (!workspaceId || !title) {
      return NextResponse.json({ error: "任务标题与工作区不能为空" }, { status: 400 });
    }

    if (roomId) {
      const { room } = await requireRoomAccess(ctx, roomId, { permission: "task:create" });
      if (room.workspaceId !== workspaceId) {
        return NextResponse.json({ error: "关联群聊不存在" }, { status: 404 });
      }
    } else {
      requireWorkspacePermission(ctx, workspaceId, "task:create");
    }

    const status = body.status && VALID_STATUSES.has(body.status) ? body.status : "backlog";
    const priority =
      body.priority && VALID_PRIORITIES.has(body.priority) ? body.priority : "medium";

    const task = await createTaskRecord({
      workspaceId,
      roomId,
      createdByUserId: ctx.user.id,
      title,
      description: body.description,
      status,
      priority,
      dueDate: body.dueDate,
      assigneeUserId: body.assigneeUserId,
      assigneeName: body.assigneeName || ctx.user.name,
      actor: { name: ctx.user.name, initial: ctx.user.avatarText },
    });

    await publishWorkbenchEvent({ type: "task_created", task });
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建任务失败");
  }
}
