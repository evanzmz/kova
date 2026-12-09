import { NextResponse } from "next/server";
import { createAgentChatSessionThread } from "@/server/domains/agents/service";
import { requireAuthContext, requireWorkspaceAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as {
      workspaceId?: string;
      targetKey?: string;
      title?: string;
      workingDirectory?: string | null;
      forceNew?: boolean;
    };
    const workspaceId = body.workspaceId?.trim() ?? "";
    const targetKey = body.targetKey?.trim() ?? "";
    if (!workspaceId || !targetKey) {
      return NextResponse.json({ error: "缺少 workspaceId 或 targetKey" }, { status: 400 });
    }
    requireWorkspaceAccess(ctx, workspaceId);

    const result = await createAgentChatSessionThread({
      workspaceId,
      userId: ctx.user.id,
      targetKey,
      title: body.title,
      workingDirectory: body.workingDirectory,
      forceNew: body.forceNew,
    });
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return authErrorResponse(error, "创建智能体会话失败");
  }
}
