import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { reorderWorkspaceTasks } from "@/server/domains/tasks/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as {
      workspaceId?: string;
      orderedTaskIds?: unknown;
    };

    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    if (
      !Array.isArray(body.orderedTaskIds) ||
      !body.orderedTaskIds.every((id): id is string => typeof id === "string")
    ) {
      return NextResponse.json({ error: "orderedTaskIds 必须为字符串数组" }, { status: 400 });
    }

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
