import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getProviderWorkspaceId, testSavedModelProvider } from "@/server/domains/providers/service";

export async function POST(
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

    let modelId: string | undefined;
    let deepCheck = false;
    try {
      const body = (await request.json()) as { modelId?: string; deepCheck?: boolean };
      modelId = body.modelId?.trim() || undefined;
      deepCheck = Boolean(body.deepCheck);
    } catch {
      // Optional JSON body
    }

    const { result, provider } = await testSavedModelProvider(providerId, modelId, { deepCheck });
    return NextResponse.json({ result, provider });
  } catch (error) {
    return authErrorResponse(error, "测试模型服务商连接失败");
  }
}
