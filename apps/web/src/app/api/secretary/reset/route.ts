import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspaceAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { resetSecretaryThread } from "@/server/domains/secretary/service";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as { workspaceId?: string };
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspaceAccess(ctx, workspaceId);
    await resetSecretaryThread(workspaceId, ctx.user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "重置 Kova 对话失败");
  }
}
