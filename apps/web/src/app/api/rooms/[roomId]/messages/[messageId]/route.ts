import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { deleteRoomMessage } from "@/server/domains/rooms/service";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ roomId: string; messageId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { roomId, messageId } = await context.params;
    const room = await getRoomRecord(roomId);
    if (!room) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, room.workspaceId);
    requireRoomMember(room, user.id);

    const deleted = await deleteRoomMessage(roomId, messageId, user.id);
    if (!deleted) {
      return NextResponse.json({ error: "消息不存在" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "撤回消息失败");
  }
}
