import { NextResponse } from "next/server";
import {
  requireAuthContext,
  requireWorkspaceAccess,
  requireWorkspacePermission,
  requireWorkspaceResourcePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse, requireRoomMember } from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { removeMemberFromRoom } from "@/server/domains/rooms/service";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ roomId: string; memberId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId, memberId } = await context.params;
    const existing = await getRoomRecord(roomId);
    if (!existing) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    requireWorkspaceAccess(ctx, existing.workspaceId);
    requireRoomMember(existing, ctx.user.id);

    const isSelfLeave = memberId === ctx.user.id;
    if (existing.isDefault) {
      requireWorkspacePermission(
        ctx,
        existing.workspaceId,
        "room:manage_any",
        "工作区默认群聊仅管理员或所有者可移除群成员"
      );
    } else if (!isSelfLeave) {
      requireWorkspaceResourcePermission(ctx, {
        workspaceId: existing.workspaceId,
        ownPermission: "room:manage_own",
        anyPermission: "room:manage_any",
        ownerUserId: existing.createdByUserId,
        forbiddenMessage: "仅群主或工作区管理员可移除群成员",
      });
    }

    const room = await removeMemberFromRoom(roomId, memberId);
    return NextResponse.json({ room });
  } catch (error) {
    return authErrorResponse(error, "移出群成员失败");
  }
}
