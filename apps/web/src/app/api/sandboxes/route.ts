import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspacePermission } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import {
  ensureTenantCloudSandbox,
  getTenantSandboxOverview,
  pauseTenantCloudSandbox,
  reapIdleCloudSandboxes,
  stopTenantCloudSandbox,
} from "@/server/domains/sandboxes/service";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId 参数" }, { status: 400 });
    }
    requireWorkspacePermission(ctx, workspaceId, "sandbox:operate_own");

    const overview = await getTenantSandboxOverview(workspaceId, ctx.user.id);
    return NextResponse.json(overview, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return authErrorResponse(error, "查询云端沙箱状态失败");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as {
      action?: "start" | "pause" | "stop" | "reap";
      workspaceId?: string;
      targetUserId?: string;
    };

    const action = body.action;
    const workspaceId = body.workspaceId?.trim();
    if (!action) {
      return NextResponse.json({ error: "缺少 action 参数" }, { status: 400 });
    }
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId 参数" }, { status: 400 });
    }

    if (action === "reap") {
      requireWorkspacePermission(
        ctx,
        workspaceId,
        "sandbox:reap_all",
        "仅工作区管理员或所有者可触发空闲沙箱回收"
      );
      const reaped = await reapIdleCloudSandboxes({ workspaceId });
      return NextResponse.json({ ok: true, workspaceId, ...reaped });
    }

    if (action === "stop") {
      const targetUserId = body.targetUserId?.trim() || ctx.user.id;
      if (targetUserId !== ctx.user.id) {
        requireWorkspacePermission(
          ctx,
          workspaceId,
          "sandbox:manage_any",
          "仅工作区管理员或所有者可强制停止他人云端沙箱"
        );
      } else {
        requireWorkspacePermission(ctx, workspaceId, "sandbox:operate_own");
      }
      const stopped = await stopTenantCloudSandbox(workspaceId, targetUserId);
      return NextResponse.json({ ok: true, targetUserId, instance: stopped });
    }

    requireWorkspacePermission(ctx, workspaceId, "sandbox:operate_own");

    if (action === "start") {
      const result = await ensureTenantCloudSandbox({
        tenant: { workspaceId, userId: ctx.user.id },
        waitForDaemonMs: 20_000,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === "pause") {
      const paused = await pauseTenantCloudSandbox(workspaceId, ctx.user.id);
      return NextResponse.json({ ok: true, instance: paused });
    }

    return NextResponse.json({ error: `不支持的操作: ${String(action)}` }, { status: 400 });
  } catch (error) {
    return authErrorResponse(error, "操作云端沙箱失败");
  }
}
