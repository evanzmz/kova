import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { updateWorkspaceConnectors } from "@/server/domains/workspaces/service";

export async function PUT(
  request: Request,
  context: { params: Promise<{ workspaceId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { workspaceId } = await context.params;
    requireWorkspacePermission(
      ctx,
      workspaceId,
      "connector:manage",
      "仅工作区所有者或管理员可配置外部连接器"
    );

    const body = (await request.json().catch(() => ({}))) as {
      enabledConnectorIds?: unknown;
    };
    if (!Array.isArray(body.enabledConnectorIds)) {
      return NextResponse.json({ error: "enabledConnectorIds 必须为数组" }, { status: 400 });
    }

    const enabledConnectorIds = await updateWorkspaceConnectors(
      workspaceId,
      body.enabledConnectorIds.filter((item): item is string => typeof item === "string")
    );

    return NextResponse.json({ ok: true, enabledConnectorIds });
  } catch (error) {
    return authErrorResponse(error, "保存连接器配置失败");
  }
}
