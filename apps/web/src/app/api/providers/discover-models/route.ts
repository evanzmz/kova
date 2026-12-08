import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { discoverWorkspaceProviderModels } from "@/server/domains/providers/service";
import type { DiscoverProviderModelsInput } from "@kova/protocol";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as Partial<DiscoverProviderModelsInput>;

    if (!body.workspaceId?.trim()) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, body.workspaceId.trim());

    if (!body.baseUrl?.trim()) {
      return NextResponse.json({ error: "请先输入 Base URL" }, { status: 400 });
    }

    const result = await discoverWorkspaceProviderModels({
      workspaceId: body.workspaceId.trim(),
      providerId: body.providerId?.trim() || undefined,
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
