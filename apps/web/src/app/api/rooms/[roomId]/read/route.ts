import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { markRoomAsRead } from "@/server/domains/rooms/service";

export async function POST(
  _request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { roomId } = await context.params;
    const room = await getRoomRecord(roomId);
    if (!room) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, room.workspaceId);
    requireRoomMember(room, user.id);

    const lastReadAt = await markRoomAsRead(roomId, user.id);
    return NextResponse.json({ ok: true, lastReadAt });
  } catch (error) {
    return authErrorResponse(error, "更新已读状态失败");
  }
}
