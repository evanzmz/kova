import { NextResponse } from "next/server";
import { resetAgentChatThread } from "@/server/domains/agents/service";
import { requireAuthContext, requireWorkspaceAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as {
      workspaceId?: string;
      targetKey?: string;
      sessionId?: string;
    };
    const workspaceId = body.workspaceId?.trim();
    const targetKey = body.targetKey?.trim();
    if (!workspaceId || !targetKey) {
      return NextResponse.json({ error: "缺少 workspaceId 或 targetKey" }, { status: 400 });
    }
    requireWorkspaceAccess(ctx, workspaceId);
    await resetAgentChatThread({
      workspaceId,
      userId: ctx.user.id,
      targetKey,
      sessionId: body.sessionId,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "重置智能体对话失败");
  }
}
