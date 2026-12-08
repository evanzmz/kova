import { NextResponse } from "next/server";
import {
  requireAuthContext,
  requireWorkspacePermission,
  requireWorkspaceResourcePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse, requireRoomMember } from "@/server/domains/auth/session";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { deleteWorkspaceRoom, updateRoomSettings } from "@/server/domains/rooms/service";
import type { RoomAiReplyMode } from "@/types/workbench";

export async function PATCH(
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
        "工作区默认群聊仅管理员或所有者可修改设置"
      );
    } else {
      requireWorkspaceResourcePermission(ctx, {
        workspaceId: existing.workspaceId,
        ownPermission: "room:manage_own",
        anyPermission: "room:manage_any",
        ownerUserId: existing.createdByUserId,
        forbiddenMessage: "仅群主或工作区管理员可修改群聊设置",
      });
    }

    const body = (await request.json()) as {
      name?: string;
      description?: string | null;
      announcement?: string | null;
      aiReplyMode?: RoomAiReplyMode;
    };

    const room = await updateRoomSettings(roomId, {
      name: body.name,
      description: body.description,
      announcement: body.announcement,
      aiReplyMode: body.aiReplyMode,
    });
    return NextResponse.json({ room });
  } catch (error) {
    return authErrorResponse(error, "更新群聊设置失败");
  }
}

export async function DELETE(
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
      return NextResponse.json({ error: "工作区默认群聊不可删除" }, { status: 403 });
    }

    requireWorkspaceResourcePermission(ctx, {
      workspaceId: existing.workspaceId,
      ownPermission: "room:manage_own",
      anyPermission: "room:manage_any",
      ownerUserId: existing.createdByUserId,
      forbiddenMessage: "仅群主或工作区管理员可删除群聊",
    });

    await deleteWorkspaceRoom(roomId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "删除群聊失败");
  }
}
