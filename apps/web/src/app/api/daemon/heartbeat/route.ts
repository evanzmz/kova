import { NextResponse } from "next/server";
import { authenticateMachineDaemonRequest } from "@/server/infra/daemon-auth";
import { reconcileOrphanedRunsForMachine, recordDaemonHeartbeat } from "@/server/domains/runtimes";
import { readCliBundleManifest } from "@/server/domains/runtimes/cli-bundle";

export async function POST(request: Request): Promise<NextResponse> {
  const auth = await authenticateMachineDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      machineId?: string;
      runningCount?: number;
      activeRunIds?: string[];
    };
    const machineId = body.machineId?.trim();
    if (!machineId) {
      return NextResponse.json({ error: "缺少 machineId" }, { status: 400 });
    }

    const activeRunIds = Array.isArray(body.activeRunIds)
      ? body.activeRunIds.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0
        )
      : undefined;

    const ok = await recordDaemonHeartbeat(
      machineId,
      auth.workspaceId,
      body.runningCount ?? (activeRunIds ? activeRunIds.length : 0),
      activeRunIds
    );
    if (!ok) {
      return NextResponse.json({ error: "runtime machine not found" }, { status: 404 });
    }

    if (activeRunIds !== undefined) {
      void reconcileOrphanedRunsForMachine(machineId, auth.workspaceId, activeRunIds).catch(
        (err) => {
          console.warn(
            "[kova-heartbeat] Failed to reconcile orphaned runs:",
            err instanceof Error ? err.message : String(err)
          );
        }
      );
    }

    const cliManifest = readCliBundleManifest();
    return NextResponse.json({
      ok: true,
      ts: new Date().toISOString(),
      ...(cliManifest
        ? {
            latestCliVersion: cliManifest.version,
            latestCliBuildHash: cliManifest.buildHash,
          }
        : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "心跳上报失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
