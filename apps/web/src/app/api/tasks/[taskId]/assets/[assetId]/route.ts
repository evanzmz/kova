import { NextResponse } from "next/server";
import { requireAuthContext, requireTaskAssetDeleteAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { deleteTaskAssetRecord } from "@/server/domains/tasks/repo";
import { publishWorkbenchEvent } from "@/server/infra/realtime";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ taskId: string; assetId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { taskId, assetId } = await context.params;
    await requireTaskAssetDeleteAccess(ctx, taskId, assetId);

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
