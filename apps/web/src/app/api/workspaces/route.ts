import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { createWorkspaceRecord } from "@/server/domains/workspaces/repo";
import { authErrorResponse, requireAuthUser } from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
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
      ownerUser: user,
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
