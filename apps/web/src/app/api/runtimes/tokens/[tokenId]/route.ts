import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { getRuntimeTokenMeta, revokeRuntimeTokenRecord } from "@/server/domains/runtimes";
import {
  requireAuthContext,
  requireWorkspaceResourcePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ tokenId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { tokenId } = await context.params;
    const meta = await getRuntimeTokenMeta(tokenId);
    if (!meta) {
      return NextResponse.json({ error: "凭证不存在" }, { status: 404 });
    }
    requireWorkspaceResourcePermission(ctx, {
      workspaceId: meta.workspaceId,
      ownPermission: "runtime:manage_own",
      anyPermission: "runtime:manage_any",
      ownerUserId: meta.ownerUserId,
      forbiddenMessage: "仅凭证创建人或工作区管理员可吊销此连接凭证",
    });

    const revoked = await revokeRuntimeTokenRecord(tokenId);
    await publishWorkbenchEvent({
      type: "runtimes_changed",
      workspaceId: revoked.workspaceId,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "吊销凭证失败");
  }
}
