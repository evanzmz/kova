import { NextResponse } from "next/server";
import { requireAuthContext, requireRoomThreadAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  previewRoomThreadShare,
  publishRoomThreadShare,
} from "@/server/domains/rooms/threads-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string; threadId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId, threadId } = await context.params;
    const { room } = await requireRoomThreadAccess(ctx, roomId, threadId);

    const body = (await request.json().catch(() => ({}))) as {
      mode?: "preview" | "publish";
      content?: string;
    };

    if (body.mode === "publish") {
      const result = await publishRoomThreadShare({
        roomId: room.id,
        threadId,
        userId: ctx.user.id,
        content: body.content ?? "",
      });
      return NextResponse.json(result);
    }

    const preview = await previewRoomThreadShare({
      roomId: room.id,
      threadId,
      userId: ctx.user.id,
    });
    return NextResponse.json(preview);
  } catch (error) {
    return authErrorResponse(error, "分享总结到群聊失败");
  }
}
