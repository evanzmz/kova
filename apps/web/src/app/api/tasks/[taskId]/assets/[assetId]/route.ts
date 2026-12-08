import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { deleteTaskAssetRecord, getTaskWorkspaceId } from "@/server/domains/tasks/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ taskId: string; assetId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { taskId, assetId } = await context.params;
    const workspaceId = await getTaskWorkspaceId(taskId);
    if (!workspaceId) {
      return NextResponse.json({ error: "任务不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const task = await deleteTaskAssetRecord(taskId, assetId);
    await publishWorkbenchEvent({
      type: "task_asset_deleted",
      task,
      assetId,
    });
    return NextResponse.json({ task });
  } catch (error) {
    return authErrorResponse(error, "删除资产失败");
  }
}
