import { createAgentChatMessageStreamResponse } from "@/server/domains/agents/service";
import { requireAuthContext, requireWorkspaceAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import type { ThinkingLevel } from "@kova/protocol";
import type { SecretaryModelOverride } from "@/types/workbench";

export async function POST(request: Request): Promise<Response> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as {
      workspaceId?: string;
      targetKey?: string;
      sessionId?: string;
      content?: string;
      attachmentFileIds?: string[];
      modelOverride?: SecretaryModelOverride | null;
      thinkingLevel?: ThinkingLevel;
      enabledConnectorIds?: string[] | null;
    };

    const workspaceId = body.workspaceId?.trim() ?? "";
    if (!workspaceId) {
      return Response.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    requireWorkspaceAccess(ctx, workspaceId);

    return await createAgentChatMessageStreamResponse({
      workspaceId,
      user: ctx.user,
      targetKey: body.targetKey ?? "",
      sessionId: body.sessionId,
      content: body.content ?? "",
      attachmentFileIds: body.attachmentFileIds,
      modelOverride: body.modelOverride ?? null,
      thinkingLevel: body.thinkingLevel,
      enabledConnectorIds: body.enabledConnectorIds,
      signal: request.signal,
    });
  } catch (error) {
    return authErrorResponse(error, "发送智能体消息失败");
  }
}
