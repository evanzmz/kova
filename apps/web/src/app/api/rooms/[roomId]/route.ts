import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { deleteWorkspaceRoom, updateRoomSettings } from "@/server/domains/rooms/service";
import type { RoomAiReplyMode } from "@/types/workbench";

export async function PATCH(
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
      name?: string;
      description?: string | null;
      announcement?: string | null;
      aiReplyMode?: RoomAiReplyMode;
    };

    const room = await updateRoomSettings(roomId, {
      name: body.name,
      description: body.description,
      announcement: body.announcement,
      aiReplyMode: body.aiReplyMode,
    });
    return NextResponse.json({ room });
  } catch (error) {
    return authErrorResponse(error, "更新群聊设置失败");
  }
}

export async function DELETE(
  _request: Request,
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

    await deleteWorkspaceRoom(roomId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "删除群聊失败");
  }
}
