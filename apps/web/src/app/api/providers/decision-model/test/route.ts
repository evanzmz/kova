import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { testWorkspaceDecisionModel } from "@/server/domains/providers/decision";
import type { TestWorkspaceDecisionConfigInput } from "@kova/protocol";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as Partial<TestWorkspaceDecisionConfigInput>;
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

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
