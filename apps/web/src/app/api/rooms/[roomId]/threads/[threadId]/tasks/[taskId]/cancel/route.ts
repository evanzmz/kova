import { NextResponse } from "next/server";
import { requireAuthContext, requireRoomThreadAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string; threadId: string; taskId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId, threadId } = await context.params;
    await requireRoomThreadAccess(ctx, roomId, threadId);

    return NextResponse.json(
      { error: "多 Agent 协作不允许手动直接取消子任务，请通过队长总控调整分工或停止协作" },
      { status: 403 }
    );
  } catch (error) {
    return authErrorResponse(error, "取消协作子任务失败");
  }
}
