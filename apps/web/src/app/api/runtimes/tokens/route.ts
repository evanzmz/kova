import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { createRuntimeTokenRecord } from "@/server/domains/runtimes";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as { workspaceId?: string; name?: string };
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspacePermission(ctx, workspaceId, "runtime:token_create");

    const result = await createRuntimeTokenRecord(workspaceId, body.name, ctx.user.id);
    await publishWorkbenchEvent({
      type: "runtimes_changed",
      workspaceId,
      userId: ctx.user.id,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "签发连接凭证失败");
  }
}
