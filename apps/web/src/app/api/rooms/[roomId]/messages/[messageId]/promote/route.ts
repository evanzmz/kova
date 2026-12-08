import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { promoteRoomMessageToThread } from "@/server/domains/rooms/threads-service";

export async function POST(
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

    const thread = await promoteRoomMessageToThread({
      roomId: room.id,
      messageId,
      user,
    });
    return NextResponse.json({ thread });
  } catch (error) {
    return authErrorResponse(error, "转入二级会话失败");
  }
}
