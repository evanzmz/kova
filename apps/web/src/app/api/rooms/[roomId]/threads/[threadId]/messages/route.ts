import { NextResponse } from "next/server";
import { requireAuthContext, requireRoomThreadAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  listRoomTeamTasksByThread,
  listRoomThreadMessages,
} from "@/server/domains/rooms/threads-repo";
import { createRoomThreadMessageStreamResponse } from "@/server/domains/rooms/threads-service";
import type { ExecutionModelOverride, ThinkingLevel } from "@kova/protocol";

export async function GET(
  request: Request,
  context: { params: Promise<{ roomId: string; threadId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId, threadId } = await context.params;
    const { thread } = await requireRoomThreadAccess(ctx, roomId, threadId);

    const [messages, tasks] = await Promise.all([
      listRoomThreadMessages(thread.id),
      thread.kind === "team" ? listRoomTeamTasksByThread(thread.id) : Promise.resolve([]),
    ]);
    return NextResponse.json(
      { thread, tasks, messages },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return authErrorResponse(error, "加载二级会话消息失败");
  }
}

interface SendThreadMessageBody {
  content?: string;
  attachmentFileIds?: string[];
  modelOverride?: ExecutionModelOverride | null;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[] | null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string; threadId: string }> }
): Promise<Response> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId, threadId } = await context.params;
    const { room } = await requireRoomThreadAccess(ctx, roomId, threadId);

    let body: SendThreadMessageBody;
    try {
      body = (await request.json()) as SendThreadMessageBody;
    } catch {
      return Response.json({ error: "请求体格式无效" }, { status: 400 });
    }

    return await createRoomThreadMessageStreamResponse({
      roomId: room.id,
      threadId,
      user: ctx.user,
      content: body.content ?? "",
      attachmentFileIds: body.attachmentFileIds,
      modelOverride: body.modelOverride ?? null,
      thinkingLevel: body.thinkingLevel,
      enabledConnectorIds: body.enabledConnectorIds ?? null,
      signal: request.signal,
    });
  } catch (error) {
    return authErrorResponse(error, "发送二级会话消息失败");
  }
}
