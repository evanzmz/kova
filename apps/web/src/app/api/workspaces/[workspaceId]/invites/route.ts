import { NextResponse } from "next/server";
import { createWorkspaceInvite } from "@/server/domains/auth/service";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceAdmin,
} from "@/server/domains/auth/session";

export async function POST(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { workspaceId } = await context.params;
    await requireWorkspaceAdmin(user.id, workspaceId);

    const body = (await request.json().catch(() => ({}))) as {
      role?: "admin" | "member";
      expiresInHours?: number | null;
      maxUses?: number | null;
    };

    const invite = await createWorkspaceInvite({
      workspaceId,
      createdByUserId: user.id,
      role: body.role === "admin" ? "admin" : "member",
      expiresInHours: body.expiresInHours,
      maxUses: body.maxUses,
    });

    return NextResponse.json({ ok: true, invite }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建工作区邀请链接失败");
  }
}
