import { NextResponse } from "next/server";
import { requireAuthContext, requireRoomAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { markRoomAsRead } from "@/server/domains/rooms/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId } = await context.params;
    await requireRoomAccess(ctx, roomId);

    const lastReadAt = await markRoomAsRead(roomId, ctx.user.id);
    return NextResponse.json({ ok: true, lastReadAt });
  } catch (error) {
    return authErrorResponse(error, "更新已读状态失败");
  }
}
