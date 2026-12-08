import { NextResponse } from "next/server";
import {
  requireAuthContext,
  requireWorkspaceAccess,
  requireWorkspacePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  createModelProvider,
  getModelProvidersForViewer,
  getWorkspacePiRuntimeInfo,
} from "@/server/domains/providers/service";
import {
  hasWorkspacePermission,
  isKeylessEndpoint,
  type CreateModelProviderInput,
  type ProviderScope,
} from "@kova/protocol";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim() || undefined;
    if (workspaceId) {
      requireWorkspaceAccess(ctx, workspaceId);
    }
    const targetWorkspaceIds = workspaceId ? [workspaceId] : Object.keys(ctx.rolesByWorkspace);

    const [providers, pi] = await Promise.all([
      getModelProvidersForViewer({
        workspaceIds: targetWorkspaceIds,
        rolesByWorkspace: ctx.rolesByWorkspace,
        userId: ctx.user.id,
      }),
      getWorkspacePiRuntimeInfo(workspaceId ?? targetWorkspaceIds[0], ctx.user.id),
    ]);
    return NextResponse.json({ providers, pi }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error, "加载模型服务商失败");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as Partial<CreateModelProviderInput>;
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    const role = requireWorkspaceAccess(ctx, workspaceId);
    const canManageWorkspace = hasWorkspacePermission(role, "provider:manage_workspace");

    // Default to workspace scope for admins if unspecified; default to personal scope for members.
    // Explicitly requesting workspace scope as a non-admin returns 403.
    let targetScope: ProviderScope;
    if (body.scope === "user") {
      targetScope = "user";
    } else if (body.scope === "workspace") {
      requireWorkspacePermission(
        ctx,
        workspaceId,
        "provider:manage_workspace",
        "仅工作区所有者或管理员可添加团队公共模型服务商"
      );
      targetScope = "workspace";
    } else {
      targetScope = canManageWorkspace ? "workspace" : "user";
    }

    if (targetScope === "user") {
      requireWorkspacePermission(ctx, workspaceId, "provider:manage_own");
    }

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
        workspaceId,
        scope: targetScope,
        ownerUserId: targetScope === "user" ? ctx.user.id : null,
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
      ctx.user.id
    );

    const [providers, pi] = await Promise.all([
      getModelProvidersForViewer({
        workspaceIds: [provider.workspaceId],
        rolesByWorkspace: ctx.rolesByWorkspace,
        userId: ctx.user.id,
      }),
      getWorkspacePiRuntimeInfo(provider.workspaceId, ctx.user.id),
    ]);

    return NextResponse.json({ provider, providers, pi }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建模型服务商失败");
  }
}
