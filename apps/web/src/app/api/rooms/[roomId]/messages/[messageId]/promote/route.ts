import { NextResponse } from "next/server";
import { requireAuthContext, requireRoomAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { promoteRoomMessageToThread } from "@/server/domains/rooms/threads-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string; messageId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId, messageId } = await context.params;
    const { room } = await requireRoomAccess(ctx, roomId);

    const thread = await promoteRoomMessageToThread({
      roomId: room.id,
      messageId,
      user: ctx.user,
    });
    return NextResponse.json({ thread });
  } catch (error) {
    return authErrorResponse(error, "转入二级会话失败");
  }
}
