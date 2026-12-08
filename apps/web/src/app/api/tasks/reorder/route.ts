import { NextResponse } from "next/server";
import {
  assertTasksReorderableByUser,
  requireAuthContext,
  requireWorkspacePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { reorderWorkspaceTasks } from "@/server/domains/tasks/repo";
import { publishWorkbenchEvent } from "@/server/infra/realtime";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as {
      workspaceId?: string;
      orderedTaskIds?: unknown;
      movedTaskId?: string;
    };

    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspacePermission(ctx, workspaceId, "task:update");

    if (
      !Array.isArray(body.orderedTaskIds) ||
      !body.orderedTaskIds.every((id): id is string => typeof id === "string")
    ) {
      return NextResponse.json({ error: "orderedTaskIds 必须为字符串数组" }, { status: 400 });
    }

    await assertTasksReorderableByUser(ctx, workspaceId, body.orderedTaskIds, body.movedTaskId);
    const orderedTaskIds = await reorderWorkspaceTasks(workspaceId, body.orderedTaskIds);
    await publishWorkbenchEvent({
      type: "tasks_reordered",
      workspaceId,
      orderedTaskIds,
    });
    return NextResponse.json({ orderedTaskIds });
  } catch (error) {
    return authErrorResponse(error, "任务排序保存失败");
  }
}
