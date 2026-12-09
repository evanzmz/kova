import { requireAuthContext, requireTaskSessionAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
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
    const ctx = await requireAuthContext(request);
    const { sessionId } = await context.params;
    await requireTaskSessionAccess(ctx, sessionId);

    const body = (await request.json()) as SendTaskSessionMessageBody;
    return await createTaskSessionMessageStreamResponse({
      sessionId,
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
    return authErrorResponse(error, "发送任务会话消息失败");
  }
}
