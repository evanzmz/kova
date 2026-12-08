import { NextResponse } from "next/server";
import { getAgentRecord } from "@/server/domains/agents/repo";
import { deleteWorkspaceCustomAgent } from "@/server/domains/agents/service";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ agentId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { agentId } = await context.params;
    const existing = await getAgentRecord(agentId);
    if (!existing) {
      return NextResponse.json({ error: "智能体不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, existing.workspaceId);
    const deleted = await deleteWorkspaceCustomAgent(agentId, existing.workspaceId);
    if (!deleted) {
      return NextResponse.json({ error: "删除智能体失败" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "删除智能体失败");
  }
}
