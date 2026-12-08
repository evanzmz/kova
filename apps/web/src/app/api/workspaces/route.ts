import { NextResponse } from "next/server";
import { requireAuthContext } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { createWorkspaceRecord } from "@/server/domains/workspaces/repo";
import { publishWorkbenchEvent } from "@/server/infra/realtime";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as {
      name?: string;
      keyPrefix?: string;
      description?: string;
    };
    const name = body.name?.trim();
    if (!name) {
      return NextResponse.json({ error: "工作区名称不能为空" }, { status: 400 });
    }

    const result = await createWorkspaceRecord({
      name,
      keyPrefix: body.keyPrefix,
      description: body.description,
      ownerUser: ctx.user,
    });

    await publishWorkbenchEvent({
      type: "workspace_created",
      workspace: result.workspace,
      defaultRoom: result.defaultRoom,
      welcomeMessage: result.welcomeMessage,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建工作区失败");
  }
}
