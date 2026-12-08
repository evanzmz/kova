import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { getRuntimeTokenWorkspaceId, revokeRuntimeTokenRecord } from "@/server/domains/runtimes";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ tokenId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { tokenId } = await context.params;
    const workspaceId = await getRuntimeTokenWorkspaceId(tokenId);
    if (!workspaceId) {
      return NextResponse.json({ error: "凭证不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const revoked = await revokeRuntimeTokenRecord(tokenId);
    await publishWorkbenchEvent({ type: "runtimes_changed", workspaceId: revoked.workspaceId });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "吊销凭证失败");
  }
}
