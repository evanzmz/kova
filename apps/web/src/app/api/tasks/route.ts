import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { createTaskRecord } from "@/server/domains/tasks/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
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

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as {
      workspaceId?: string;
      roomId?: string;
      title?: string;
      description?: string;
      status?: TaskStatus;
      priority?: TaskPriority;
      dueDate?: string;
      assigneeName?: string;
    };

    const workspaceId = body.workspaceId?.trim();
    const roomId = body.roomId?.trim() ?? "";
    const title = body.title?.trim();

    if (!workspaceId || !title) {
      return NextResponse.json({ error: "任务标题与工作区不能为空" }, { status: 400 });
    }

    await requireWorkspaceMember(user.id, workspaceId);

    if (roomId) {
      const room = await getRoomRecord(roomId);
      if (!room || room.workspaceId !== workspaceId) {
        return NextResponse.json({ error: "关联群聊不存在" }, { status: 404 });
      }
      requireRoomMember(room, user.id);
    }

    const status = body.status && VALID_STATUSES.has(body.status) ? body.status : "backlog";
    const priority =
      body.priority && VALID_PRIORITIES.has(body.priority) ? body.priority : "medium";

    const task = await createTaskRecord({
      workspaceId,
      roomId,
      title,
      description: body.description,
      status,
      priority,
      dueDate: body.dueDate,
      assigneeName: body.assigneeName || user.name,
      actor: { name: user.name, initial: user.avatarText },
    });

    await publishWorkbenchEvent({ type: "task_created", task });
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建任务失败");
  }
}
