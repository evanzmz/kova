import { NextResponse } from "next/server";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import {
  requireAuthContext,
  requireWorkspacePermission,
  requireWorkspaceResourcePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse, requireRoomMember } from "@/server/domains/auth/session";
import { resetRoomConversation } from "@/server/domains/rooms/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId } = await context.params;
    const room = await getRoomRecord(roomId);
    if (!room) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    requireRoomMember(room, ctx.user.id);

    if (room.isDefault) {
      requireWorkspacePermission(
        ctx,
        room.workspaceId,
        "room:manage_any",
        "工作区默认群聊仅管理员或所有者可清空上下文"
      );
    } else {
      requireWorkspaceResourcePermission(ctx, {
        workspaceId: room.workspaceId,
        ownPermission: "room:manage_own",
        anyPermission: "room:manage_any",
        ownerUserId: room.createdByUserId,
        forbiddenMessage: "仅群主或工作区管理员可清空群聊上下文",
      });
    }

    await resetRoomConversation(roomId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "重置会话失败");
  }
}
