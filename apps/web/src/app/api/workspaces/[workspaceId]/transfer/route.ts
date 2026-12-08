import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { transferWorkspaceOwnership } from "@/server/domains/workspaces/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { workspaceId } = await context.params;
    requireWorkspacePermission(
      ctx,
      workspaceId,
      "workspace:transfer",
      "仅工作区所有者可转让所有权"
    );

    const body = (await request.json().catch(() => ({}))) as { targetUserId?: string };
    const targetUserId = body.targetUserId?.trim();
    if (!targetUserId) {
      return NextResponse.json({ error: "缺少目标成员 userId" }, { status: 400 });
    }

    await transferWorkspaceOwnership({
      workspaceId,
      currentOwnerId: ctx.user.id,
      targetUserId,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "转让工作区所有权失败");
  }
}
