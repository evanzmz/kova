import { NextResponse } from "next/server";
import {
  requireAuthContext,
  requireRoomAccess,
  requireTaskAccess,
  requireWorkspacePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  filterVisibleWorkspaceFilesForUser,
  listWorkspaceFiles,
} from "@/server/domains/files/service";
import type { WorkspaceFileKind } from "@kova/protocol";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId 参数" }, { status: 400 });
    }
    requireWorkspacePermission(ctx, workspaceId, "file:read");

    const rawKind = searchParams.get("kind")?.trim();
    const kind: WorkspaceFileKind | "all" =
      rawKind === "upload" || rawKind === "artifact" ? rawKind : "all";
    const query = searchParams.get("query")?.trim() || undefined;
    const taskId = searchParams.get("taskId")?.trim() || undefined;
    const roomId = searchParams.get("roomId")?.trim() || undefined;

    if (roomId) {
      const { room } = await requireRoomAccess(ctx, roomId, { permission: "file:read" });
      if (room.workspaceId !== workspaceId) {
        return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
      }
    }

    if (taskId) {
      const { meta } = await requireTaskAccess(ctx, taskId, { permission: "file:read" });
      if (meta.workspaceId !== workspaceId) {
        return NextResponse.json({ error: "任务不存在" }, { status: 404 });
      }
    }

    const files = await listWorkspaceFiles(workspaceId, { kind, query, taskId, roomId });
    const visibleFiles = await filterVisibleWorkspaceFilesForUser(workspaceId, files, ctx.user.id);
    return NextResponse.json({ files: visibleFiles });
  } catch (error) {
    return authErrorResponse(error, "查询工作区文件失败");
  }
}
