import { NextResponse } from "next/server";
import { getUserAuthSnapshot } from "@/server/domains/auth/authz-cache";
import { signRunJwt } from "@/server/domains/auth/jwt";
import { claimNextAgentRunForMachine } from "@/server/domains/runtimes";
import { authenticateMachineDaemonRequest } from "@/server/infra/daemon-auth";
import type { WorkspaceRole } from "@kova/protocol";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";

export async function POST(request: Request): Promise<NextResponse> {
  const auth = await authenticateMachineDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as { machineId?: string };
    const machineId = body.machineId?.trim();
    if (!machineId) {
      return NextResponse.json({ error: "缺少 machineId" }, { status: 400 });
    }

    const run = await claimNextAgentRunForMachine(machineId, auth.workspaceId);
    if (!run) {
      return NextResponse.json({ run: null });
    }

    const actingUserId = run.userId?.trim() || auth.userId?.trim() || DEFAULT_LOCAL_USER_ID;
    let role: WorkspaceRole = "member";
    if (actingUserId === DEFAULT_LOCAL_USER_ID) {
      role = "owner";
    } else {
      const snapshot = await getUserAuthSnapshot(actingUserId);
      role = snapshot?.roles[run.workspaceId] ?? "member";
    }

    const runToken = await signRunJwt({
      userId: actingUserId,
      workspaceId: run.workspaceId,
      runId: run.id,
      scopeType: run.scopeType,
      scopeId: run.scopeId,
      ...(run.roomId ? { roomId: run.roomId } : {}),
      role,
      enabledConnectorIds: run.enabledConnectorIds,
    });

    return NextResponse.json({ run: { ...run, runToken } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "认领执行任务失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
