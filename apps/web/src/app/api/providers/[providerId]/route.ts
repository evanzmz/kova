import { NextResponse } from "next/server";
import { requireAuthContext } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  deleteModelProvider,
  getModelProvidersForViewer,
  getWorkspacePiRuntimeInfo,
  requireProviderManageAccess,
  updateModelProvider,
} from "@/server/domains/providers/service";
import type { UpdateModelProviderInput } from "@kova/protocol";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ providerId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { providerId } = await context.params;
    await requireProviderManageAccess(ctx, providerId);

    const body = (await request.json()) as UpdateModelProviderInput;
    const provider = await updateModelProvider(providerId, body, ctx.user.id);
    const [providers, pi] = await Promise.all([
      getModelProvidersForViewer({
        workspaceIds: [provider.workspaceId],
        rolesByWorkspace: ctx.rolesByWorkspace,
        userId: ctx.user.id,
      }),
      getWorkspacePiRuntimeInfo(provider.workspaceId, ctx.user.id),
    ]);
    return NextResponse.json({ provider, providers, pi });
  } catch (error) {
    return authErrorResponse(error, "更新模型服务商失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ providerId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { providerId } = await context.params;
    await requireProviderManageAccess(ctx, providerId);

    const result = await deleteModelProvider(providerId, ctx.user.id);
    const pi = await getWorkspacePiRuntimeInfo(result.workspaceId, ctx.user.id);
    return NextResponse.json({ ok: true, pi });
  } catch (error) {
    return authErrorResponse(error, "删除模型服务商失败");
  }
}
