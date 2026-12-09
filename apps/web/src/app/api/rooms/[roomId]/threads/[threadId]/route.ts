import { NextResponse } from "next/server";
import { requireAuthContext, requireRoomThreadAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { softDeleteRoomThread } from "@/server/domains/rooms/threads-service";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ roomId: string; threadId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId, threadId } = await context.params;
    await requireRoomThreadAccess(ctx, roomId, threadId);

    const result = await softDeleteRoomThread({
      roomId,
      threadId,
      userId: ctx.user.id,
    });
    return NextResponse.json({ ok: true, deleted: result.deleted, roomId, threadId });
  } catch (error) {
    return authErrorResponse(error, "删除二级会话失败");
  }
}
