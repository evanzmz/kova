import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  discoverWorkspaceProviderModels,
  requireProviderManageAccess,
} from "@/server/domains/providers/service";
import type { DiscoverProviderModelsInput } from "@kova/protocol";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as Partial<DiscoverProviderModelsInput>;

    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspacePermission(ctx, workspaceId, "provider:manage_own");

    const providerId = body.providerId?.trim() || undefined;
    if (providerId) {
      await requireProviderManageAccess(ctx, providerId, workspaceId);
    }

    if (!body.baseUrl?.trim()) {
      return NextResponse.json({ error: "请先输入 Base URL" }, { status: 400 });
    }

    const result = await discoverWorkspaceProviderModels({
      workspaceId,
      providerId,
      preset: body.preset,
      api: body.api ?? "openai-completions",
      baseUrl: body.baseUrl.trim(),
      apiKey: body.apiKey,
      headers: body.headers,
      authHeader: body.authHeader,
    });

    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error, "拉取模型列表失败");
  }
}
