import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import {
  previewRoomThreadShare,
  publishRoomThreadShare,
} from "@/server/domains/rooms/threads-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string; threadId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { roomId, threadId } = await context.params;
    const room = await getRoomRecord(roomId);
    if (!room) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, room.workspaceId);
    requireRoomMember(room, user.id);

    const body = (await request.json().catch(() => ({}))) as {
      mode?: "preview" | "publish";
      content?: string;
    };

    if (body.mode === "publish") {
      const result = await publishRoomThreadShare({
        roomId: room.id,
        threadId,
        content: body.content ?? "",
      });
      return NextResponse.json(result);
    }

    const preview = await previewRoomThreadShare({
      roomId: room.id,
      threadId,
    });
    return NextResponse.json(preview);
  } catch (error) {
    return authErrorResponse(error, "分享总结到群聊失败");
  }
}
