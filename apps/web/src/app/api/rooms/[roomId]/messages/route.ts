import { requireAuthContext, requireRoomAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { createRoomMessageStreamResponse } from "@/server/domains/rooms/service";
import type { ExecutionModelOverride, ThinkingLevel } from "@kova/protocol";

interface SendMessageBody {
  content?: string;
  mentions?: string[];
  attachmentFileIds?: string[];
  replyToMessageId?: string | null;
  triggerAi?: boolean;
  runtimeId?: string | null;
  modelOverride?: ExecutionModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<Response> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId } = await context.params;
    await requireRoomAccess(ctx, roomId);

    let body: SendMessageBody;
    try {
      body = (await request.json()) as SendMessageBody;
    } catch {
      return Response.json({ error: "请求体格式无效" }, { status: 400 });
    }

    return await createRoomMessageStreamResponse({
      roomId,
      user: ctx.user,
      userId: ctx.user.id,
      content: body.content ?? "",
      mentions: body.mentions,
      attachmentFileIds: body.attachmentFileIds,
      replyToMessageId: body.replyToMessageId ?? null,
      triggerAi: body.triggerAi,
      runtimeId: body.runtimeId ?? null,
      modelOverride: body.modelOverride ?? null,
      thinkingLevel: body.thinkingLevel,
      enabledConnectorIds: body.enabledConnectorIds ?? null,
      signal: request.signal,
    });
  } catch (error) {
    return authErrorResponse(error, "发送群聊消息失败");
  }
}
