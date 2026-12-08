import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import {
  ensureTenantCloudSandbox,
  getTenantSandboxOverview,
  pauseTenantCloudSandbox,
  reapIdleCloudSandboxes,
  stopTenantCloudSandbox,
} from "@/server/domains/sandboxes/service";
import { CloudSandboxNotConfiguredError } from "@kova/sandbox";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get("workspaceId")?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const overview = await getTenantSandboxOverview(workspaceId, user.id);
    return NextResponse.json(overview, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return authErrorResponse(error, "读取云端沙箱状态失败");
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as {
      action?: "ensure" | "pause" | "stop" | "reap";
      workspaceId?: string;
    };

    const action = body.action ?? "ensure";

    if (action === "reap") {
      const reaped = await reapIdleCloudSandboxes();
      return NextResponse.json({ ok: true, ...reaped });
    }

    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    if (action === "pause") {
      const instance = await pauseTenantCloudSandbox(workspaceId, user.id);
      return NextResponse.json({ ok: true, instance });
    }

    if (action === "stop") {
      const instance = await stopTenantCloudSandbox(workspaceId, user.id);
      return NextResponse.json({ ok: true, instance });
    }

    const ensured = await ensureTenantCloudSandbox({
      tenant: { workspaceId, userId: user.id },
    });
    return NextResponse.json({ ok: true, ...ensured });
  } catch (error) {
    if (error instanceof CloudSandboxNotConfiguredError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 412 });
    }
    return authErrorResponse(error, "操作云端沙箱失败");
  }
}
