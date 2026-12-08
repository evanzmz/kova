import { NextResponse } from "next/server";
import { getAgentRecord } from "@/server/domains/agents/repo";
import {
  deleteWorkspaceCustomAgent,
  updateWorkspaceCustomAgent,
} from "@/server/domains/agents/service";
import {
  requireAuthContext,
  requireWorkspaceResourcePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import type { CustomAgentItem } from "@/types/workbench";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ agentId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { agentId } = await context.params;
    const existing = await getAgentRecord(agentId);
    if (!existing) {
      return NextResponse.json({ error: "智能体不存在" }, { status: 404 });
    }

    requireWorkspaceResourcePermission(ctx, {
      workspaceId: existing.workspaceId,
      ownPermission: "agent:manage_own",
      anyPermission: "agent:manage_any",
      ownerUserId: existing.createdByUserId,
      forbiddenMessage: "仅智能体创建人或工作区管理员可修改该智能体",
    });

    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      role?: string | null;
      systemPrompt?: string | null;
      avatarText?: string;
      avatarTone?: CustomAgentItem["avatarTone"];
    };

    const agent = await updateWorkspaceCustomAgent(agentId, existing.workspaceId, body);
    if (!agent) {
      return NextResponse.json({ error: "智能体不存在" }, { status: 404 });
    }
    return NextResponse.json({ agent });
  } catch (error) {
    return authErrorResponse(error, "更新智能体失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ agentId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { agentId } = await context.params;
    const existing = await getAgentRecord(agentId);
    if (!existing) {
      return NextResponse.json({ error: "智能体不存在" }, { status: 404 });
    }

    requireWorkspaceResourcePermission(ctx, {
      workspaceId: existing.workspaceId,
      ownPermission: "agent:manage_own",
      anyPermission: "agent:manage_any",
      ownerUserId: existing.createdByUserId,
      forbiddenMessage: "仅智能体创建人或工作区管理员可删除该智能体",
    });

    const deleted = await deleteWorkspaceCustomAgent(agentId, existing.workspaceId);
    if (!deleted) {
      return NextResponse.json({ error: "删除智能体失败" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "删除智能体失败");
  }
}
