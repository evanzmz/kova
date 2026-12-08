import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import {
  deleteTaskRecord,
  getTaskWorkspaceId,
  updateTaskRecord,
} from "@/server/domains/tasks/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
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
    const user = await requireAuthUser();
    const { taskId } = await context.params;
    const workspaceId = await getTaskWorkspaceId(taskId);
    if (!workspaceId) {
      return NextResponse.json({ error: "任务不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const body = (await request.json()) as {
      title?: string;
      description?: string;
      status?: TaskStatus;
      priority?: TaskPriority;
      dueDate?: string;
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
        assigneeName: body.assigneeName,
      },
      { name: user.name, initial: user.avatarText }
    );

    await publishWorkbenchEvent({ type: "task_updated", task });
    return NextResponse.json({ task });
  } catch (error) {
    return authErrorResponse(error, "更新任务失败");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { taskId } = await context.params;
    const workspaceId = await getTaskWorkspaceId(taskId);
    if (!workspaceId) {
      return NextResponse.json({ error: "任务不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    await deleteTaskRecord(taskId);
    await publishWorkbenchEvent({ type: "task_deleted", taskId });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "删除任务失败");
  }
}
