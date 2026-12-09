import { NextResponse } from "next/server";
import { requireAuthContext } from "@/server/domains/auth/guard";
import { authErrorResponse, requireRoomMember } from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { updateMyRoomPreferences } from "@/server/domains/rooms/service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId } = await context.params;
    const room = await getRoomRecord(roomId);
    if (!room) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    requireRoomMember(room, ctx.user.id);

    const body = (await request.json().catch(() => ({}))) as {
      localWorkingDirectory?: string | null;
    };

    const updated = await updateMyRoomPreferences({
      room,
      userId: ctx.user.id,
      localWorkingDirectory: body.localWorkingDirectory ?? null,
    });
    return NextResponse.json(updated);
  } catch (error) {
    return authErrorResponse(error, "更新个人群聊工作目录配置失败");
  }
}
