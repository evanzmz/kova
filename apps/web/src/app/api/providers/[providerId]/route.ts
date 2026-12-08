import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import {
  deleteModelProvider,
  getModelProvidersForWorkspace,
  getProviderWorkspaceId,
  getWorkspacePiRuntimeInfo,
  updateModelProvider,
} from "@/server/domains/providers/service";
import type { UpdateModelProviderInput } from "@kova/protocol";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ providerId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { providerId } = await context.params;
    const workspaceId = await getProviderWorkspaceId(providerId);
    if (!workspaceId) {
      return NextResponse.json({ error: "模型服务商不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const body = (await request.json()) as UpdateModelProviderInput;
    const provider = await updateModelProvider(providerId, body, user.id);
    const [providers, pi] = await Promise.all([
      getModelProvidersForWorkspace(provider.workspaceId),
      getWorkspacePiRuntimeInfo(provider.workspaceId),
    ]);
    return NextResponse.json({ provider, providers, pi });
  } catch (error) {
    return authErrorResponse(error, "更新模型服务商失败");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ providerId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { providerId } = await context.params;
    const workspaceId = await getProviderWorkspaceId(providerId);
    if (!workspaceId) {
      return NextResponse.json({ error: "模型服务商不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const result = await deleteModelProvider(providerId, user.id);
    const pi = await getWorkspacePiRuntimeInfo(result.workspaceId);
    return NextResponse.json({ ok: true, pi });
  } catch (error) {
    return authErrorResponse(error, "删除模型服务商失败");
  }
}
