import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { deleteTaskRecord, updateTaskRecord } from "@/server/domains/tasks/repo";
import { requireAuthContext, requireTaskAccess } from "@/server/domains/auth/guard";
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

export async function PATCH(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { taskId } = await context.params;
    await requireTaskAccess(ctx, taskId, { permission: "task:update", requireEditable: true });

    const body = (await request.json()) as {
      title?: string;
      description?: string;
      status?: TaskStatus;
      priority?: TaskPriority;
      dueDate?: string;
      assigneeUserId?: string;
      assigneeName?: string;
    };

    const status = body.status && VALID_STATUSES.has(body.status) ? body.status : undefined;
    const priority =
      body.priority && VALID_PRIORITIES.has(body.priority) ? body.priority : undefined;

    const task = await updateTaskRecord(
      taskId,
      {
        title: body.title,
        description: body.description,
        status,
        priority,
        dueDate: body.dueDate,
        assigneeUserId: body.assigneeUserId,
        assigneeName: body.assigneeName,
      },
      { name: ctx.user.name, initial: ctx.user.avatarText }
    );

    await publishWorkbenchEvent({ type: "task_updated", task });
    return NextResponse.json({ task });
  } catch (error) {
    return authErrorResponse(error, "更新任务失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { taskId } = await context.params;
    await requireTaskAccess(ctx, taskId, {
      ownAnyPermission: {
        ownPermission: "task:delete_own",
        anyPermission: "task:delete_any",
      },
      forbiddenMessage: "仅任务创建人或工作区管理员可删除任务",
    });

    await deleteTaskRecord(taskId);
    await publishWorkbenchEvent({ type: "task_deleted", taskId });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "删除任务失败");
  }
}
