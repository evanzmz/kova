import { getRoomRecord } from "@/server/domains/rooms/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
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
    const user = await requireAuthUser();
    const { roomId } = await context.params;
    const room = await getRoomRecord(roomId);
    if (!room) {
      return Response.json({ error: "群聊不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, room.workspaceId);
    requireRoomMember(room, user.id);

    let body: SendMessageBody;
    try {
      body = (await request.json()) as SendMessageBody;
    } catch {
      return Response.json({ error: "请求体格式无效" }, { status: 400 });
    }

    return createRoomMessageStreamResponse({
      roomId,
      user,
      userId: user.id,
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
