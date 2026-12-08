import { NextResponse } from "next/server";
import {
  assertFileUploadTargetAccessible,
  requireAuthContext,
  requireWorkspacePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { createPresignedWorkspaceUpload } from "@/server/domains/files/service";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as {
      workspaceId?: string;
      filename?: string;
      mimeType?: string;
      size?: number;
      roomId?: string;
      taskId?: string;
      sessionId?: string;
      visibilityScope?: "workspace" | "personal";
    };

    const workspaceId = body.workspaceId?.trim() ?? "";
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspacePermission(ctx, workspaceId, "file:upload");

    const roomId = body.roomId?.trim() || undefined;
    const taskId = body.taskId?.trim() || undefined;
    const sessionId = body.sessionId?.trim() || undefined;
    const visibilityScope = body.visibilityScope === "personal" ? "personal" : undefined;
    await assertFileUploadTargetAccessible(ctx, workspaceId, { roomId, taskId, sessionId });

    const plan = await createPresignedWorkspaceUpload({
      workspaceId,
      userId: ctx.user.id,
      filename: body.filename ?? "",
      mimeType: body.mimeType,
      size: typeof body.size === "number" ? body.size : undefined,
      roomId,
      sessionId,
      visibilityScope,
    });

    return NextResponse.json({ ok: true, plan });
  } catch (error) {
    return authErrorResponse(error, "生成预签名上传链接失败");
  }
}
