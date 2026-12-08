import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";

export async function POST(
  _request: Request,
  context: { params: Promise<{ roomId: string; threadId: string; taskId: string }> }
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

    return NextResponse.json(
      { error: "多 Agent 协作不允许直接与子 Agent 对话，所有调度请通过队长总控完成" },
      { status: 403 }
    );
  } catch (error) {
    return authErrorResponse(error, "向队员发送消息失败");
  }
}
