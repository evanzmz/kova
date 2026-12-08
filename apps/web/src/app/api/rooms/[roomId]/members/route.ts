import { NextResponse } from "next/server";
import {
  requireAuthContext,
  requireWorkspacePermission,
  requireWorkspaceResourcePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse, requireRoomMember } from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { addMemberToRoom } from "@/server/domains/rooms/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { roomId } = await context.params;
    const existing = await getRoomRecord(roomId);
    if (!existing) {
      return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
    }
    requireRoomMember(existing, ctx.user.id);

    if (existing.isDefault) {
      requireWorkspacePermission(
        ctx,
        existing.workspaceId,
        "room:manage_any",
        "工作区默认群聊仅管理员或所有者可添加成员或智能体"
      );
    } else {
      requireWorkspaceResourcePermission(ctx, {
        workspaceId: existing.workspaceId,
        ownPermission: "room:manage_own",
        anyPermission: "room:manage_any",
        ownerUserId: existing.createdByUserId,
        forbiddenMessage: "仅群主或工作区管理员可添加群成员",
      });
    }

    const body = (await request.json()) as {
      kind?: "custom_agent" | "local_runtime" | "human";
      agentId?: string;
      runtimeId?: string;
      userId?: string;
    };

    if (body.kind === "custom_agent" && body.agentId?.trim()) {
      const room = await addMemberToRoom(
        roomId,
        {
          kind: "custom_agent",
          agentId: body.agentId.trim(),
        },
        ctx.user.id
      );
      return NextResponse.json({ room });
    }
    if (body.kind === "local_runtime" && body.runtimeId?.trim()) {
      const room = await addMemberToRoom(
        roomId,
        {
          kind: "local_runtime",
          runtimeId: body.runtimeId.trim(),
        },
        ctx.user.id
      );
      return NextResponse.json({ room });
    }
    if (body.kind === "human" && body.userId?.trim()) {
      const room = await addMemberToRoom(
        roomId,
        {
          kind: "human",
          userId: body.userId.trim(),
        },
        ctx.user.id
      );
      return NextResponse.json({ room });
    }

    return NextResponse.json({ error: "缺少有效的成员参数" }, { status: 400 });
  } catch (error) {
    return authErrorResponse(error, "添加群成员失败");
  }
}
