import { NextResponse } from "next/server";
import {
  requireAuthContext,
  requireWorkspaceAccess,
  requireWorkspacePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  removeWorkspaceMember,
  updateWorkspaceMemberRole,
} from "@/server/domains/workspaces/service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ workspaceId: string; userId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { workspaceId, userId: targetUserId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { role?: string };
    const nextRole = body.role === "admin" ? "admin" : body.role === "member" ? "member" : null;
    if (!nextRole) {
      return NextResponse.json(
        { error: "无效的目标角色，仅支持 admin 或 member" },
        { status: 400 }
      );
    }

    const actorRole = requireWorkspacePermission(
      ctx,
      workspaceId,
      nextRole === "admin" ? "member:promote_admin" : "member:demote_admin",
      "仅工作区所有者可任命或撤销管理员"
    );

    await updateWorkspaceMemberRole({
      workspaceId,
      actorRole,
      targetUserId,
      nextRole,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "更新成员角色失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ workspaceId: string; userId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { workspaceId, userId: targetUserId } = await context.params;
    const actorRole = requireWorkspaceAccess(ctx, workspaceId);

    await removeWorkspaceMember({
      workspaceId,
      actorUserId: ctx.user.id,
      actorRole,
      targetUserId,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "移除工作区成员失败");
  }
}
