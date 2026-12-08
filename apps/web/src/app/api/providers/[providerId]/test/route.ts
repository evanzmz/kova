import { NextResponse } from "next/server";
import { requireAuthContext } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  requireProviderManageAccess,
  testSavedModelProvider,
} from "@/server/domains/providers/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ providerId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { providerId } = await context.params;
    await requireProviderManageAccess(ctx, providerId);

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
