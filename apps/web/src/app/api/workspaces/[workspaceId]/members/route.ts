import { NextResponse } from "next/server";
import { listWorkspaceInvites, listWorkspaceMembers } from "@/server/domains/auth/service";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { hasWorkspacePermission } from "@kova/protocol";

export async function GET(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { workspaceId } = await context.params;
    const role = requireWorkspacePermission(ctx, workspaceId, "member:read");
    const canManageInvites = hasWorkspacePermission(role, "member:invite_member");
    const canManageAdminInvites = hasWorkspacePermission(role, "member:invite_admin");

    const [rawMembers, rawInvites] = await Promise.all([
      listWorkspaceMembers(workspaceId),
      canManageInvites ? listWorkspaceInvites(workspaceId) : Promise.resolve([]),
    ]);

    const members =
      role === "owner" || role === "admin"
        ? rawMembers
        : rawMembers.map((m) => ({
            ...m,
            email: m.userId === ctx.user.id ? m.email : undefined,
          }));

    const invites = canManageAdminInvites
      ? rawInvites
      : rawInvites.filter((inv) => inv.role === "member");

    return NextResponse.json(
      { members, invites, currentRole: role },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return authErrorResponse(error, "查询工作区成员失败");
  }
}
