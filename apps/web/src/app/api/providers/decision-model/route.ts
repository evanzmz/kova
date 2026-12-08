import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getWorkspaceDecisionConfig } from "@/server/domains/providers/decision-repo";
import { updateWorkspaceDecisionModelConfig } from "@/server/domains/providers/decision";
import type { UpdateWorkspaceDecisionConfigInput } from "@kova/protocol";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);
    const config = await getWorkspaceDecisionConfig(workspaceId);
    return NextResponse.json({ config }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error, "加载决策模型配置失败");
  }
}

export async function PUT(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as Partial<UpdateWorkspaceDecisionConfigInput>;
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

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
