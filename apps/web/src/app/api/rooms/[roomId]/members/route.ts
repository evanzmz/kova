import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { addMemberToRoom } from "@/server/domains/rooms/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { roomId } = await context.params;
    const existing = await getRoomRecord(roomId);
    if (!existing) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, existing.workspaceId);
    requireRoomMember(existing, user.id);

    const body = (await request.json()) as {
      kind?: "custom_agent" | "local_runtime" | "human";
      agentId?: string;
      runtimeId?: string;
      userId?: string;
    };

    if (body.kind === "custom_agent" && body.agentId?.trim()) {
      const room = await addMemberToRoom(roomId, {
        kind: "custom_agent",
        agentId: body.agentId.trim(),
      });
      return NextResponse.json({ room });
    }
    if (body.kind === "local_runtime" && body.runtimeId?.trim()) {
      const room = await addMemberToRoom(roomId, {
        kind: "local_runtime",
        runtimeId: body.runtimeId.trim(),
      });
      return NextResponse.json({ room });
    }
    if (body.kind === "human" && body.userId?.trim()) {
      const room = await addMemberToRoom(roomId, {
        kind: "human",
        userId: body.userId.trim(),
      });
      return NextResponse.json({ room });
    }

    return NextResponse.json({ error: "缺少有效的成员参数" }, { status: 400 });
  } catch (error) {
    return authErrorResponse(error, "添加群成员失败");
  }
}
