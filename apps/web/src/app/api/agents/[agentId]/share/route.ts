import { NextResponse } from "next/server";
import { getAgentRecord } from "@/server/domains/agents/repo";
import {
  requestCustomAgentShare,
  reviewCustomAgentShare,
  unshareCustomAgent,
} from "@/server/domains/agents/service";
import {
  requireAuthContext,
  requireWorkspacePermission,
  requireWorkspaceResourcePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function POST(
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

    const body = (await request.json().catch(() => ({}))) as {
      action?: "request" | "approve" | "reject" | "unshare";
      reason?: string;
    };

    if (body.action === "request") {
      requireWorkspaceResourcePermission(ctx, {
        workspaceId: existing.workspaceId,
        ownPermission: "agent:manage_own",
        anyPermission: "agent:manage_own", // Strictly creator only
        ownerUserId: existing.createdByUserId,
        forbiddenMessage: "仅创建人可申请分享该智能体",
      });
      if (existing.createdByUserId !== ctx.user.id) {
        return NextResponse.json({ error: "仅创建人可申请分享该智能体" }, { status: 403 });
      }
      const agent = await requestCustomAgentShare({
        agentId,
        workspaceId: existing.workspaceId,
        userId: ctx.user.id,
      });
      return NextResponse.json({ agent });
    }

    if (body.action === "approve" || body.action === "reject") {
      requireWorkspacePermission(
        ctx,
        existing.workspaceId,
        "agent:review_share",
        "仅工作区所有者或管理员可审批智能体分享申请"
      );
      const agent = await reviewCustomAgentShare({
        agentId,
        workspaceId: existing.workspaceId,
        reviewerUserId: ctx.user.id,
        decision: body.action,
        reason: body.reason,
      });
      return NextResponse.json({ agent });
    }

    if (body.action === "unshare") {
      requireWorkspaceResourcePermission(ctx, {
        workspaceId: existing.workspaceId,
        ownPermission: "agent:manage_own",
        anyPermission: "agent:manage_any",
        ownerUserId: existing.createdByUserId,
        forbiddenMessage: "仅创建人或管理员可取消分享该智能体",
      });
      const agent = await unshareCustomAgent({
        agentId,
        workspaceId: existing.workspaceId,
      });
      return NextResponse.json({ agent });
    }

    return NextResponse.json({ error: "无效的分享操作类型" }, { status: 400 });
  } catch (error) {
    return authErrorResponse(error, "处理智能体分享操作失败");
  }
}
