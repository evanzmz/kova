import { NextResponse } from "next/server";
import { requireAuthContext, requireRoomAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  listRoomTeamTasksGroupedByThreads,
  listRoomThreadsByRoom,
  sanitizeRoomTeamTaskForViewer,
  sanitizeRoomThreadForViewer,
} from "@/server/domains/rooms/threads-repo";

export async function GET(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId } = await context.params;
    const { room } = await requireRoomAccess(ctx, roomId);

    const rawThreads = await listRoomThreadsByRoom(room.id);
    const ownerByThreadId = new Map(rawThreads.map((t) => [t.id, t.createdByUserId]));
    const threads = rawThreads.map((t) => sanitizeRoomThreadForViewer(t, ctx.user.id));
    const teamIds = rawThreads.filter((t) => t.kind === "team").map((t) => t.id);
    const rawTasksByThread = await listRoomTeamTasksGroupedByThreads(teamIds);
    const tasksByThread = Object.fromEntries(
      Object.entries(rawTasksByThread).map(([tid, tasks]) => {
        const ownerUserId = ownerByThreadId.get(tid);
        return [
          tid,
          tasks.map((task) => sanitizeRoomTeamTaskForViewer(task, ownerUserId, ctx.user.id)),
        ];
      })
    );
    return NextResponse.json(
      { threads, tasksByThread },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return authErrorResponse(error, "加载群聊会话列表失败");
  }
}
