import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspaceAccess } from "@/server/domains/auth/guard";
import { authErrorResponse, requireRoomMember } from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { deleteRoomMessage } from "@/server/domains/rooms/service";
import { hasWorkspacePermission } from "@kova/protocol";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ roomId: string; messageId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId, messageId } = await context.params;
    const room = await getRoomRecord(roomId);
    if (!room) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    const role = requireWorkspaceAccess(ctx, room.workspaceId);
    requireRoomMember(room, ctx.user.id);

    const deleted = await deleteRoomMessage(roomId, messageId, ctx.user.id, {
      canDeleteAny: hasWorkspacePermission(role, "room:delete_any_message"),
    });
    if (!deleted) {
      return NextResponse.json({ error: "消息不存在" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "撤回消息失败");
  }
}
