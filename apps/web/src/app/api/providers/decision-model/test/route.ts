import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { testWorkspaceDecisionModel } from "@/server/domains/providers/decision";
import type { TestWorkspaceDecisionConfigInput } from "@kova/protocol";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as Partial<TestWorkspaceDecisionConfigInput>;
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspacePermission(
      ctx,
      workspaceId,
      "decision_model:manage",
      "仅工作区所有者或管理员可测试路由决策模型"
    );

    const result = await testWorkspaceDecisionModel({
      workspaceId,
      sampleMessage: body.sampleMessage,
      draft: body.draft,
    });

    return NextResponse.json({ result });
  } catch (error) {
    return authErrorResponse(error, "测试决策模型失败");
  }
}
