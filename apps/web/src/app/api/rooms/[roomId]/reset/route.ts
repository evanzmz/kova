import { NextResponse } from "next/server";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { resetRoomConversation } from "@/server/domains/rooms/service";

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
    await resetRoomConversation(roomId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "重置会话失败");
  }
}
