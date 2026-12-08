import { NextResponse } from "next/server";
import {
  assertFileUploadTargetAccessible,
  requireAuthContext,
  requireWorkspacePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  filterVisibleWorkspaceFilesForUser,
  listWorkspaceFiles,
  uploadWorkspaceFile,
} from "@/server/domains/files/service";
import type { WorkspaceFileKind } from "@kova/protocol";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspacePermission(ctx, workspaceId, "file:read");
    const files = await listWorkspaceFiles(workspaceId, { kind: "upload" as WorkspaceFileKind });
    const visibleFiles = await filterVisibleWorkspaceFilesForUser(workspaceId, files, ctx.user.id);
    return NextResponse.json({ files: visibleFiles });
  } catch (error) {
    return authErrorResponse(error, "读取上传文件列表失败");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const formData = await request.formData();
    const workspaceId = String(formData.get("workspaceId") ?? "").trim();
    const roomId = String(formData.get("roomId") ?? "").trim() || undefined;
    const taskId = String(formData.get("taskId") ?? "").trim() || undefined;
    const sessionId = String(formData.get("sessionId") ?? "").trim() || undefined;
    const rawScope = String(formData.get("visibilityScope") ?? "").trim();
    const visibilityScope = rawScope === "personal" ? "personal" : undefined;
    const file = formData.get("file");

    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspacePermission(ctx, workspaceId, "file:upload");
    await assertFileUploadTargetAccessible(ctx, workspaceId, { roomId, taskId, sessionId });

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "缺少上传文件 file 字段" }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const uploaded = await uploadWorkspaceFile({
      workspaceId,
      userId: ctx.user.id,
      filename: file.name,
      mimeType: file.type || "application/octet-stream",
      data: Buffer.from(arrayBuffer),
      roomId,
      taskId,
      sessionId,
      visibilityScope,
    });

    return NextResponse.json({ ok: true, file: uploaded }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "上传文件失败");
  }
}
