import { createAgentChatMessageStreamResponse } from "@/server/domains/agents/service";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import type { ThinkingLevel } from "@kova/protocol";
import type { SecretaryModelOverride } from "@/types/workbench";

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as {
      workspaceId?: string;
      targetKey?: string;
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
    await requireWorkspaceMember(user.id, workspaceId);

    return createAgentChatMessageStreamResponse({
      workspaceId,
      user,
      targetKey: body.targetKey ?? "",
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
