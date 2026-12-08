import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import {
  listWorkspaceFiles,
  uploadWorkspaceFile,
  WorkspaceFileError,
} from "@/server/domains/files/service";
import { getRoomRecord, listUserRoomIds } from "@/server/domains/rooms/repo";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);
    const [files, visibleRoomIds] = await Promise.all([
      listWorkspaceFiles(workspaceId, { kind: "upload" }),
      listUserRoomIds(user.id, [workspaceId]),
    ]);
    const visibleRoomIdSet = new Set(visibleRoomIds);
    return NextResponse.json({
      files: files.filter((f) => !f.roomId || visibleRoomIdSet.has(f.roomId)),
    });
  } catch (error) {
    if (error instanceof WorkspaceFileError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return authErrorResponse(error, "读取上传文件列表失败");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const formData = await request.formData();
    const workspaceId = String(formData.get("workspaceId") ?? "").trim();
    const roomId = String(formData.get("roomId") ?? "").trim() || undefined;
    const taskId = String(formData.get("taskId") ?? "").trim() || undefined;
    const sessionId = String(formData.get("sessionId") ?? "").trim() || undefined;
    const file = formData.get("file");

    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    if (roomId) {
      const room = await getRoomRecord(roomId);
      if (!room || room.workspaceId !== workspaceId) {
        return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
      }
      requireRoomMember(room, user.id);
    }

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "缺少上传文件 file 字段" }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const uploaded = await uploadWorkspaceFile({
      workspaceId,
      userId: user.id,
      filename: file.name,
      mimeType: file.type || "application/octet-stream",
      data: Buffer.from(arrayBuffer),
      roomId,
      taskId,
      sessionId,
    });

    return NextResponse.json({ ok: true, file: uploaded }, { status: 201 });
  } catch (error) {
    if (error instanceof WorkspaceFileError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return authErrorResponse(error, "上传文件失败");
  }
}
