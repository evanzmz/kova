import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  deleteWorkspaceRecord,
  updateWorkspaceSettings,
} from "@/server/domains/workspaces/service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { workspaceId } = await context.params;
    requireWorkspacePermission(
      ctx,
      workspaceId,
      "workspace:update",
      "仅工作区所有者或管理员可修改工作区设置"
    );

    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      description?: string | null;
      keyPrefix?: string;
    };

    const workspace = await updateWorkspaceSettings(workspaceId, {
      name: body.name,
      description: body.description,
      keyPrefix: body.keyPrefix,
    });

    return NextResponse.json({ workspace });
  } catch (error) {
    return authErrorResponse(error, "更新工作区失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { workspaceId } = await context.params;
    requireWorkspacePermission(ctx, workspaceId, "workspace:delete", "仅工作区所有者可解散工作区");

    await deleteWorkspaceRecord(workspaceId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "解散工作区失败");
  }
}
