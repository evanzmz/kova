import { NextResponse } from "next/server";
import { revokeWorkspaceInvite } from "@/server/domains/auth/service";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceAdmin,
} from "@/server/domains/auth/session";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ workspaceId: string; inviteId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { workspaceId, inviteId } = await context.params;
    await requireWorkspaceAdmin(user.id, workspaceId);
    await revokeWorkspaceInvite(workspaceId, inviteId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "吊销邀请链接失败");
  }
}
