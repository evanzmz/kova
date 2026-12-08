import { getTaskSessionWorkspaceId } from "@/server/domains/tasks/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { createTaskSessionMessageStreamResponse } from "@/server/domains/tasks/session-service";
import type { ExecutionModelOverride, ThinkingLevel } from "@kova/protocol";

interface SendTaskSessionMessageBody {
  content?: string;
  attachmentFileIds?: string[];
  modelOverride?: ExecutionModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
): Promise<Response> {
  try {
    const user = await requireAuthUser();
    const { sessionId } = await context.params;
    const workspaceId = await getTaskSessionWorkspaceId(sessionId);
    if (!workspaceId) {
      return Response.json({ error: "任务会话不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    let body: SendTaskSessionMessageBody;
    try {
      body = (await request.json()) as SendTaskSessionMessageBody;
    } catch {
      return Response.json({ error: "请求体格式无效" }, { status: 400 });
    }

    return createTaskSessionMessageStreamResponse({
      sessionId,
      user,
      userId: user.id,
      content: body.content ?? "",
      attachmentFileIds: body.attachmentFileIds,
      modelOverride: body.modelOverride ?? null,
      thinkingLevel: body.thinkingLevel,
      enabledConnectorIds: body.enabledConnectorIds ?? null,
      signal: request.signal,
    });
  } catch (error) {
    return authErrorResponse(error, "发送任务会话消息失败");
  }
}
