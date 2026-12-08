import { NextResponse } from "next/server";
import { listWorkspaceInvites, listWorkspaceMembers } from "@/server/domains/auth/service";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function GET(
  _request: Request,
  context: { params: Promise<{ workspaceId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { workspaceId } = await context.params;
    const role = await requireWorkspaceMember(user.id, workspaceId);
    const isAdmin = role === "owner" || role === "admin";

    const [members, invites] = await Promise.all([
      listWorkspaceMembers(workspaceId),
      isAdmin ? listWorkspaceInvites(workspaceId) : Promise.resolve([]),
    ]);

    return NextResponse.json(
      { members, invites, currentRole: role },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return authErrorResponse(error, "查询工作区成员失败");
  }
}
