import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspaceAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  createSecretaryMessageStreamResponse,
  getSecretaryHistory,
} from "@/server/domains/secretary/service";
import type { ThinkingLevel } from "@kova/protocol";
import type { SecretaryModelOverride } from "@/types/workbench";

interface SendSecretaryMessageBody {
  workspaceId?: string;
  content?: string;
  attachmentFileIds?: string[];
  modelOverride?: SecretaryModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspaceAccess(ctx, workspaceId);
    const messages = await getSecretaryHistory(workspaceId, ctx.user.id);
    return NextResponse.json({ messages }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error, "查询对话记录失败");
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const ctx = await requireAuthContext(request);
    let body: SendSecretaryMessageBody;
    try {
      body = (await request.json()) as SendSecretaryMessageBody;
    } catch {
      return Response.json({ error: "请求体格式无效" }, { status: 400 });
    }

    const workspaceId = body.workspaceId?.trim() ?? "";
    if (!workspaceId) {
      return Response.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspaceAccess(ctx, workspaceId);

    return await createSecretaryMessageStreamResponse({
      workspaceId,
      user: ctx.user,
      userId: ctx.user.id,
      content: body.content ?? "",
      attachmentFileIds: body.attachmentFileIds,
      modelOverride: body.modelOverride ?? null,
      thinkingLevel: body.thinkingLevel,
      enabledConnectorIds: body.enabledConnectorIds ?? null,
      signal: request.signal,
    });
  } catch (error) {
    return authErrorResponse(error, "发送消息失败");
  }
}
