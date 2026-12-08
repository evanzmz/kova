import { NextResponse } from "next/server";
import { requireInternalToolAuth } from "@/server/infra/daemon-auth";
import {
  getInternalRoomMessages,
  InternalToolError,
  postInternalRoomMessage,
} from "@/server/domains/tools/service";

export async function GET(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<NextResponse> {
  const guard = await requireInternalToolAuth(request, { connectorId: "workspace-ops" });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;

  try {
    const { roomId } = await context.params;
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") ?? "30");
    const result = await getInternalRoomMessages(
      auth.workspaceId,
      decodeURIComponent(roomId),
      limit,
      auth.userId
    );
    return NextResponse.json(result);
  } catch (error) {
    const status = error instanceof InternalToolError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "查询群聊消息失败";
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<NextResponse> {
  const guard = await requireInternalToolAuth(request, { connectorId: "workspace-ops" });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;

  try {
    const { roomId } = await context.params;
    const body = (await request.json()) as {
      content?: string;
      senderName?: string;
      senderHandle?: string;
    };
    const result = await postInternalRoomMessage(
      auth.workspaceId,
      decodeURIComponent(roomId),
      {
        content: body.content ?? "",
        senderName: body.senderName,
        senderHandle: body.senderHandle,
      },
      auth.userId
    );
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const status = error instanceof InternalToolError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "发送群聊消息失败";
    return NextResponse.json({ error: message }, { status });
  }
}
