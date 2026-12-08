import { NextResponse } from "next/server";
import { resetAgentChatThread } from "@/server/domains/agents/service";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as { workspaceId?: string; targetKey?: string };
    const workspaceId = body.workspaceId?.trim();
    const targetKey = body.targetKey?.trim();
    if (!workspaceId || !targetKey) {
      return NextResponse.json({ error: "缺少 workspaceId 或 targetKey" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);
    await resetAgentChatThread({ workspaceId, userId: user.id, targetKey });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "重置智能体对话失败");
  }
}
