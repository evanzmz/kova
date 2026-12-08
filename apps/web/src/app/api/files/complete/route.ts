import { NextResponse } from "next/server";
import {
  assertFileUploadTargetAccessible,
  requireAuthContext,
  requireWorkspacePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { completePresignedWorkspaceUpload } from "@/server/domains/files/service";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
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
    requireWorkspacePermission(ctx, workspaceId, "file:upload");

    const roomId = body.roomId?.trim() || undefined;
    const taskId = body.taskId?.trim() || undefined;
    const sessionId = body.sessionId?.trim() || undefined;
    await assertFileUploadTargetAccessible(ctx, workspaceId, { roomId, taskId, sessionId });

    const file = await completePresignedWorkspaceUpload({
      workspaceId,
      userId: ctx.user.id,
      fileId: body.fileId ?? "",
      storageKey: body.storageKey ?? "",
      filename: body.filename ?? "",
      mimeType: body.mimeType,
      roomId,
      taskId,
      sessionId,
    });

    return NextResponse.json({ ok: true, file }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "确认上传文件失败");
  }
}
