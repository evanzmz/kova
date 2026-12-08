import { NextResponse } from "next/server";
import { revokeWorkspaceInvite } from "@/server/domains/auth/service";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ workspaceId: string; inviteId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { workspaceId, inviteId } = await context.params;
    const role = requireWorkspacePermission(
      ctx,
      workspaceId,
      "member:revoke_invite",
      "仅管理员或所有者可吊销邀请链接"
    );
    await revokeWorkspaceInvite(workspaceId, inviteId, role);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "吊销邀请链接失败");
  }
}
