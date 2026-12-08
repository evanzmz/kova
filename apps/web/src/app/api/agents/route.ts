import { NextResponse } from "next/server";
import {
  createWorkspaceCustomAgent,
  listWorkspaceCustomAgents,
} from "@/server/domains/agents/service";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import type { CustomAgentItem } from "@/types/workbench";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);
    const list = await listWorkspaceCustomAgents(workspaceId);
    return NextResponse.json({ agents: list });
  } catch (error) {
    return authErrorResponse(error, "加载智能体列表失败");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as {
      workspaceId?: string;
      name?: string;
      handle?: string;
      role?: string;
      systemPrompt?: string;
      avatarText?: string;
      avatarTone?: CustomAgentItem["avatarTone"];
    };
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);
    if (!body.name?.trim()) {
      return NextResponse.json({ error: "请输入智能体名称" }, { status: 400 });
    }

    const agent = await createWorkspaceCustomAgent({
      workspaceId,
      name: body.name,
      handle: body.handle,
      role: body.role,
      systemPrompt: body.systemPrompt,
      avatarText: body.avatarText,
      avatarTone: body.avatarTone,
    });
    return NextResponse.json({ agent }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建智能体失败");
  }
}
