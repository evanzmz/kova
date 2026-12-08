import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { testDraftModelProvider } from "@/server/domains/providers/service";
import type { TestDraftProviderInput } from "@kova/protocol";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as Partial<TestDraftProviderInput>;

    if (!body.workspaceId?.trim()) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, body.workspaceId.trim());

    if (!body.baseUrl?.trim()) {
      return NextResponse.json({ error: "请先输入 Base URL" }, { status: 400 });
    }

    const result = await testDraftModelProvider({
      workspaceId: body.workspaceId.trim(),
      providerId: body.providerId?.trim() || undefined,
      providerKey: body.providerKey?.trim() || undefined,
      name: body.name?.trim() || undefined,
      preset: body.preset,
      api: body.api ?? "openai-completions",
      baseUrl: body.baseUrl.trim(),
      apiKey: body.apiKey,
      headers: body.headers,
      authHeader: body.authHeader,
      compat: body.compat,
      models: Array.isArray(body.models) ? body.models : [],
      targetModelId: body.targetModelId?.trim() || undefined,
      deepCheck: Boolean(body.deepCheck),
    });

    return NextResponse.json({ result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error, "测试草稿连接失败");
  }
}
