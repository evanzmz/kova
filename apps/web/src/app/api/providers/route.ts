import { NextResponse } from "next/server";
import {
  authErrorResponse,
  listUserWorkspaceIds,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import {
  createModelProvider,
  getModelProvidersForWorkspace,
  getWorkspacePiRuntimeInfo,
} from "@/server/domains/providers/service";
import { isKeylessEndpoint, type CreateModelProviderInput } from "@kova/protocol";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim() || undefined;
    if (workspaceId) {
      await requireWorkspaceMember(user.id, workspaceId);
    }
    const allowedWs = new Set(await listUserWorkspaceIds(user.id));
    const [allProviders, pi] = await Promise.all([
      getModelProvidersForWorkspace(workspaceId),
      getWorkspacePiRuntimeInfo(workspaceId),
    ]);
    const providers = allProviders.filter((p) => allowedWs.has(p.workspaceId));
    return NextResponse.json({ providers, pi }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error, "加载模型服务商失败");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as Partial<CreateModelProviderInput>;
    if (!body.workspaceId?.trim()) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, body.workspaceId.trim());

    if (!body.name?.trim()) {
      return NextResponse.json({ error: "服务商名称不能为空" }, { status: 400 });
    }
    if (!body.baseUrl?.trim()) {
      return NextResponse.json({ error: "Base URL 不能为空" }, { status: 400 });
    }
    const preset = body.preset ?? "custom-openai";
    const apiKey = (body.apiKey ?? "").trim();
    if (!apiKey && !isKeylessEndpoint(preset, body.baseUrl)) {
      return NextResponse.json({ error: "API Key 不能为空" }, { status: 400 });
    }
    if (!Array.isArray(body.models) || body.models.length === 0) {
      return NextResponse.json({ error: "请至少配置一个模型" }, { status: 400 });
    }

    const provider = await createModelProvider(
      {
        workspaceId: body.workspaceId.trim(),
        preset,
        providerKey: body.providerKey,
        name: body.name.trim(),
        api: body.api ?? "openai-completions",
        baseUrl: body.baseUrl.trim(),
        apiKey,
        headers: body.headers,
        authHeader: body.authHeader,
        compatProfile: body.compatProfile,
        compat: body.compat,
        models: body.models,
        defaultModelId: body.defaultModelId ?? null,
        enabled: body.enabled ?? true,
        isDefault: body.isDefault ?? false,
      },
      user.id
    );

    const [providers, pi] = await Promise.all([
      getModelProvidersForWorkspace(provider.workspaceId),
      getWorkspacePiRuntimeInfo(provider.workspaceId),
    ]);

    return NextResponse.json({ provider, providers, pi }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建模型服务商失败");
  }
}
