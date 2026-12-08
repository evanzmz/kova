import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { createRoomRecord } from "@/server/domains/rooms/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as {
      workspaceId?: string;
      name?: string;
      description?: string;
      memberUserIds?: string[];
    };
    const workspaceId = body.workspaceId?.trim();
    const name = body.name?.trim();
    if (!workspaceId || !name) {
      return NextResponse.json({ error: "缺少工作区或群聊名称" }, { status: 400 });
    }

    const creatorRole = await requireWorkspaceMember(user.id, workspaceId);
    const memberUserIds = Array.isArray(body.memberUserIds)
      ? body.memberUserIds.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0
        )
      : undefined;

    const room = await createRoomRecord({
      workspaceId,
      name,
      description: body.description,
      creatorUser: user,
      creatorRole,
      memberUserIds,
    });

    await publishWorkbenchEvent({ type: "room_created", room });
    return NextResponse.json({ room }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建群聊失败");
  }
}
