import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import {
  completePresignedWorkspaceUpload,
  WorkspaceFileError,
} from "@/server/domains/files/service";
import { getRoomRecord } from "@/server/domains/rooms/repo";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as {
      workspaceId?: string;
      fileId?: string;
      storageKey?: string;
      filename?: string;
      mimeType?: string;
      roomId?: string;
      taskId?: string;
      sessionId?: string;
    };

    const workspaceId = body.workspaceId?.trim() ?? "";
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const roomId = body.roomId?.trim() || undefined;
    if (roomId) {
      const room = await getRoomRecord(roomId);
      if (!room || room.workspaceId !== workspaceId) {
        return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
      }
      requireRoomMember(room, user.id);
    }

    const file = await completePresignedWorkspaceUpload({
      workspaceId,
      userId: user.id,
      fileId: body.fileId ?? "",
      storageKey: body.storageKey ?? "",
      filename: body.filename ?? "",
      mimeType: body.mimeType,
      roomId,
      taskId: body.taskId,
      sessionId: body.sessionId,
    });

    return NextResponse.json({ ok: true, file }, { status: 201 });
  } catch (error) {
    if (error instanceof WorkspaceFileError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return authErrorResponse(error, "确认上传文件失败");
  }
}
