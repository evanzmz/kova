import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import {
  deleteRuntimeMachineRecord,
  getRuntimeMachineMeta,
  updateRuntimeMachineVisibility,
} from "@/server/domains/runtimes";
import {
  requireAuthContext,
  requireWorkspacePermission,
  requireWorkspaceResourcePermission,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import type { RuntimeVisibility } from "@kova/protocol";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ machineId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { machineId } = await context.params;
    const meta = await getRuntimeMachineMeta(machineId);
    if (!meta) {
      return NextResponse.json({ error: "节点不存在" }, { status: 404 });
    }
    if (meta.kind === "cloud" || meta.kind === "cloud-sandbox") {
      return NextResponse.json(
        { error: "云端 Harness 沙箱始终为个人隔离实例，不可共享" },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as { visibility?: RuntimeVisibility };
    const nextVisibility: RuntimeVisibility = body.visibility === "shared" ? "shared" : "private";

    if (nextVisibility === "shared") {
      // Only an Admin/Owner who owns the machine (or a machine without an owner) can mark it shared,
      // preventing an admin from forcibly exposing another member's private laptop.
      requireWorkspacePermission(
        ctx,
        meta.workspaceId,
        "runtime:share_machine",
        "仅工作区管理员或所有者可将节点设为团队共享"
      );
      if (meta.ownerUserId && meta.ownerUserId !== ctx.user.id) {
        return NextResponse.json(
          { error: "仅机器绑定人本人且具备管理员权限时可将其设为团队共享" },
          { status: 403 }
        );
      }
    } else {
      requireWorkspaceResourcePermission(ctx, {
        workspaceId: meta.workspaceId,
        ownPermission: "runtime:manage_own",
        anyPermission: "runtime:manage_any",
        ownerUserId: meta.ownerUserId,
        forbiddenMessage: "仅节点所有者或工作区管理员可取消共享",
      });
    }

    const updated = await updateRuntimeMachineVisibility(machineId, nextVisibility);
    await publishWorkbenchEvent({
      type: "runtimes_changed",
      workspaceId: updated.workspaceId,
      machineId,
    });
    return NextResponse.json({ ok: true, visibility: updated.visibility });
  } catch (error) {
    return authErrorResponse(error, "更新节点可见性失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ machineId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { machineId } = await context.params;
    const meta = await getRuntimeMachineMeta(machineId);
    if (!meta) {
      return NextResponse.json({ error: "节点不存在" }, { status: 404 });
    }
    requireWorkspaceResourcePermission(ctx, {
      workspaceId: meta.workspaceId,
      ownPermission: "runtime:manage_own",
      anyPermission: "runtime:manage_any",
      ownerUserId: meta.ownerUserId,
      forbiddenMessage: "仅节点所有者或工作区管理员可移除此本地节点",
    });

    const deleted = await deleteRuntimeMachineRecord(machineId);
    await publishWorkbenchEvent({
      type: "runtimes_changed",
      workspaceId: deleted.workspaceId,
      machineId,
      userId: deleted.visibility === "private" ? deleted.ownerUserId : undefined,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "移除机器失败");
  }
}
