import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { removeMemberFromRoom } from "@/server/domains/rooms/service";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ roomId: string; memberId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { roomId, memberId } = await context.params;
    const existing = await getRoomRecord(roomId);
    if (!existing) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, existing.workspaceId);
    requireRoomMember(existing, user.id);

    const room = await removeMemberFromRoom(roomId, memberId);
    return NextResponse.json({ room });
  } catch (error) {
    return authErrorResponse(error, "移出群成员失败");
  }
}
