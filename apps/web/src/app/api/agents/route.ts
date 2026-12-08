import { NextResponse } from "next/server";
import {
  createWorkspaceCustomAgent,
  listWorkspaceCustomAgents,
} from "@/server/domains/agents/service";
import {
  requireAuthContext,
  requireWorkspaceAccess,
  requireWorkspacePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { hasWorkspacePermission, type AgentShareStatus } from "@kova/protocol";
import type { CustomAgentItem } from "@/types/workbench";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspaceAccess(ctx, workspaceId);
    const list = await listWorkspaceCustomAgents(workspaceId, {
      userId: ctx.user.id,
      rolesByWorkspace: ctx.rolesByWorkspace,
    });
    return NextResponse.json({ agents: list });
  } catch (error) {
    return authErrorResponse(error, "加载智能体列表失败");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as {
      workspaceId?: string;
      name?: string;
      handle?: string;
      role?: string;
      systemPrompt?: string;
      avatarText?: string;
      avatarTone?: CustomAgentItem["avatarTone"];
      shareStatus?: AgentShareStatus;
    };
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    const role = requireWorkspacePermission(ctx, workspaceId, "agent:create");
    if (!body.name?.trim()) {
      return NextResponse.json({ error: "请输入智能体名称" }, { status: 400 });
    }

    // Members always create private agents first; Admins/Owners can optionally create shared agents directly.
    const canApproveDirectly = hasWorkspacePermission(role, "agent:review_share");
    const initialShareStatus: AgentShareStatus =
      body.shareStatus === "approved" && canApproveDirectly ? "approved" : "private";

    const agent = await createWorkspaceCustomAgent({
      workspaceId,
      createdByUserId: ctx.user.id,
      shareStatus: initialShareStatus,
      name: body.name,
      handle: body.handle,
      role: body.role,
      systemPrompt: body.systemPrompt,
      avatarText: body.avatarText,
      avatarTone: body.avatarTone,
    });
    return NextResponse.json({ agent }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建智能体失败");
  }
}
