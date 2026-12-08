import { NextResponse } from "next/server";
import { createWorkspaceInvite } from "@/server/domains/auth/service";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function POST(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { workspaceId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      role?: "admin" | "member";
      expiresInHours?: number | null;
      maxUses?: number | null;
    };

    const targetRole: "admin" | "member" = body.role === "admin" ? "admin" : "member";
    requireWorkspacePermission(
      ctx,
      workspaceId,
      targetRole === "admin" ? "member:invite_admin" : "member:invite_member",
      targetRole === "admin"
        ? "仅工作区所有者可生成管理员邀请链接"
        : "仅管理员或所有者可生成成员邀请链接"
    );

    const invite = await createWorkspaceInvite({
      workspaceId,
      createdByUserId: ctx.user.id,
      role: targetRole,
      expiresInHours: body.expiresInHours,
      maxUses: body.maxUses,
    });

    return NextResponse.json({ ok: true, invite }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建工作区邀请链接失败");
  }
}
