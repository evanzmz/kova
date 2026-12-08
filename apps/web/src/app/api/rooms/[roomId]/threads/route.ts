import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import {
  listRoomTeamTasksGroupedByThreads,
  listRoomThreadsByRoom,
} from "@/server/domains/rooms/threads-repo";

export async function GET(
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

    const threads = await listRoomThreadsByRoom(room.id);
    const teamIds = threads.filter((t) => t.kind === "team").map((t) => t.id);
    const tasksByThread = await listRoomTeamTasksGroupedByThreads(teamIds);
    return NextResponse.json(
      { threads, tasksByThread },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return authErrorResponse(error, "加载群聊会话列表失败");
  }
}
