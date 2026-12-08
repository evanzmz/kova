import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { getWorkspaceDecisionConfig } from "@/server/domains/providers/decision-repo";
import { updateWorkspaceDecisionModelConfig } from "@/server/domains/providers/decision";
import type { UpdateWorkspaceDecisionConfigInput } from "@kova/protocol";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspacePermission(
      ctx,
      workspaceId,
      "provider:read_workspace_config",
      "仅工作区所有者或管理员可查看路由决策模型配置"
    );
    const config = await getWorkspaceDecisionConfig(workspaceId);
    return NextResponse.json({ config }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error, "加载决策模型配置失败");
  }
}

export async function PUT(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as Partial<UpdateWorkspaceDecisionConfigInput>;
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspacePermission(
      ctx,
      workspaceId,
      "decision_model:manage",
      "仅工作区所有者或管理员可配置路由决策模型"
    );

    const config = await updateWorkspaceDecisionModelConfig({
      workspaceId,
      mode: body.mode === "system_one" ? "system_one" : "text_llm",
      textProviderId: body.textProviderId,
      textModelId: body.textModelId,
      systemOnePreset: body.systemOnePreset,
      systemOneBaseUrl: body.systemOneBaseUrl,
      systemOneApiKey: body.systemOneApiKey,
      systemOneModelId: body.systemOneModelId,
      confidenceThreshold: body.confidenceThreshold,
      lowConfidencePolicy: body.lowConfidencePolicy,
    });

    return NextResponse.json({ config });
  } catch (error) {
    return authErrorResponse(error, "保存决策模型配置失败");
  }
}
