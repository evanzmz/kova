import { NextResponse } from "next/server";
import { getAgentChatSessionMeta } from "@/server/domains/agents/repo";
import {
  softDeleteAgentChatSessionThread,
  updateAgentChatSessionDirectory,
} from "@/server/domains/agents/service";
import { requireAuthContext, requireWorkspaceAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { sessionId } = await context.params;
    const sessionMeta = await getAgentChatSessionMeta(sessionId);
    if (!sessionMeta || sessionMeta.userId !== ctx.user.id) {
      return NextResponse.json({ error: "智能体会话不存在或无权访问" }, { status: 404 });
    }
    requireWorkspaceAccess(ctx, sessionMeta.workspaceId);

    const body = (await request.json().catch(() => ({}))) as {
      workingDirectory?: string | null;
    };
    const session = await updateAgentChatSessionDirectory({
      workspaceId: sessionMeta.workspaceId,
      userId: ctx.user.id,
      sessionId: sessionMeta.id,
      workingDirectory: body.workingDirectory ?? null,
    });
    return NextResponse.json({ session });
  } catch (error) {
    return authErrorResponse(error, "更新会话工作目录失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { sessionId } = await context.params;
    const sessionMeta = await getAgentChatSessionMeta(sessionId);
    if (!sessionMeta) {
      return NextResponse.json({ error: "智能体会话不存在或已删除" }, { status: 404 });
    }
    requireWorkspaceAccess(ctx, sessionMeta.workspaceId);

    const result = await softDeleteAgentChatSessionThread({
      sessionId,
      userId: ctx.user.id,
    });
    return NextResponse.json({
      ok: true,
      deleted: result.deleted,
      sessionId,
      targetKey: result.targetKey ?? sessionMeta.targetKey,
    });
  } catch (error) {
    return authErrorResponse(error, "删除智能体会话失败");
  }
}
