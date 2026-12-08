import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import {
  getRoomThreadInRoom,
  listRoomTeamTasksByThread,
  listRoomThreadMessages,
} from "@/server/domains/rooms/threads-repo";
import { createRoomThreadMessageStreamResponse } from "@/server/domains/rooms/threads-service";
import type { ExecutionModelOverride, ThinkingLevel } from "@kova/protocol";

export async function GET(
  _request: Request,
  context: { params: Promise<{ roomId: string; threadId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { roomId, threadId } = await context.params;
    const room = await getRoomRecord(roomId);
    if (!room) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, room.workspaceId);
    requireRoomMember(room, user.id);

    const thread = await getRoomThreadInRoom(room.id, threadId);
    if (!thread) {
      return NextResponse.json({ error: "二级会话不存在" }, { status: 404 });
    }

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
    const user = await requireAuthUser();
    const { roomId, threadId } = await context.params;
    const room = await getRoomRecord(roomId);
    if (!room) {
      return Response.json({ error: "群聊不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, room.workspaceId);
    requireRoomMember(room, user.id);

    let body: SendThreadMessageBody;
    try {
      body = (await request.json()) as SendThreadMessageBody;
    } catch {
      return Response.json({ error: "请求体格式无效" }, { status: 400 });
    }

    return createRoomThreadMessageStreamResponse({
      roomId: room.id,
      threadId,
      user,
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
