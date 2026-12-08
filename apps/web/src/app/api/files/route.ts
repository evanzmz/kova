import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { listWorkspaceFiles, WorkspaceFileError } from "@/server/domains/files/service";
import { getRoomRecord, listUserRoomIds } from "@/server/domains/rooms/repo";
import type { WorkspaceFileKind } from "@kova/protocol";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const rawKind = searchParams.get("kind")?.trim();
    const kind: WorkspaceFileKind | "all" =
      rawKind === "upload" || rawKind === "artifact" ? rawKind : "all";
    const query = searchParams.get("query")?.trim() || undefined;
    const taskId = searchParams.get("taskId")?.trim() || undefined;
    const roomId = searchParams.get("roomId")?.trim() || undefined;

    if (roomId) {
      const room = await getRoomRecord(roomId);
      if (!room || room.workspaceId !== workspaceId) {
        return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
      }
      requireRoomMember(room, user.id);
    }

    const [files, visibleRoomIds] = await Promise.all([
      listWorkspaceFiles(workspaceId, { kind, query, taskId, roomId }),
      roomId ? Promise.resolve([roomId]) : listUserRoomIds(user.id, [workspaceId]),
    ]);
    const visibleRoomIdSet = new Set(visibleRoomIds);
    const filteredFiles = files.filter((f) => !f.roomId || visibleRoomIdSet.has(f.roomId));
    return NextResponse.json({ files: filteredFiles });
  } catch (error) {
    if (error instanceof WorkspaceFileError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return authErrorResponse(error, "查询工作区文件失败");
  }
}
