import { NextResponse } from "next/server";
import { requireAuthContext, requireWorkspaceAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { getRuntimeMachineMeta } from "@/server/domains/runtimes";
import { getMachineHeartbeats, requestDaemonDirectoryBrowse } from "@/server/infra/realtime";

async function authorizeMachineHostBrowse(request: Request, machineId: string) {
  const ctx = await requireAuthContext(request);
  const machine = await getRuntimeMachineMeta(machineId);
  if (!machine) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "运行节点不存在" }, { status: 404 }),
    };
  }
  requireWorkspaceAccess(ctx, machine.workspaceId);

  if (machine.kind === "cloud" || machine.kind === "cloud-sandbox") {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "仅支持浏览本地桥接节点的工作目录" }, { status: 400 }),
    };
  }

  // Only the machine owner (or unowned dev machine) may browse or pick arbitrary host paths
  if (machine.ownerUserId && machine.ownerUserId !== ctx.user.id) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "仅机器绑定人本人可浏览和切换该主机的本地工作目录" },
        { status: 403 }
      ),
    };
  }

  const hb = (await getMachineHeartbeats([machine.id])).get(machine.id);
  if (!hb?.alive) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "本地节点当前离线，请先运行 kova-runtime connect 或直接手动输入目录路径" },
        { status: 409 }
      ),
    };
  }

  return { ok: true as const, machine };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ machineId: string }> }
): Promise<NextResponse> {
  try {
    const { machineId } = await context.params;
    const guard = await authorizeMachineHostBrowse(request, machineId);
    if (!guard.ok) return guard.response;

    const url = new URL(request.url);
    const targetPath = url.searchParams.get("path")?.trim() || undefined;
    const result = await requestDaemonDirectoryBrowse(machineId, {
      action: "list",
      path: targetPath,
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "浏览本地工作目录失败";
    if (error instanceof Error && error.message.includes("超时")) {
      return NextResponse.json({ error: message }, { status: 504 });
    }
    return authErrorResponse(error, message);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ machineId: string }> }
): Promise<NextResponse> {
  try {
    const { machineId } = await context.params;
    const guard = await authorizeMachineHostBrowse(request, machineId);
    if (!guard.ok) return guard.response;

    const body = (await request.json().catch(() => ({}))) as {
      action?: "list" | "mkdir";
      path?: string;
      folderName?: string;
    };
    const action = body.action === "mkdir" ? "mkdir" : "list";
    const result = await requestDaemonDirectoryBrowse(machineId, {
      action,
      path: body.path?.trim() || undefined,
      folderName: body.folderName?.trim() || undefined,
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "操作本地工作目录失败";
    if (error instanceof Error && error.message.includes("超时")) {
      return NextResponse.json({ error: message }, { status: 504 });
    }
    return authErrorResponse(error, message);
  }
}
