import { NextResponse } from "next/server";
import { authenticateDaemonRequest } from "@/server/infra/daemon-auth";
import { recordDaemonHeartbeat } from "@/server/domains/runtimes";

export async function POST(request: Request): Promise<NextResponse> {
  const auth = await authenticateDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      machineId?: string;
      runningCount?: number;
    };
    const machineId = body.machineId?.trim();
    if (!machineId) {
      return NextResponse.json({ error: "缺少 machineId" }, { status: 400 });
    }

    const ok = await recordDaemonHeartbeat(machineId, auth.workspaceId, body.runningCount ?? 0);
    if (!ok) {
      return NextResponse.json({ error: "runtime machine not found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true, ts: new Date().toISOString() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "心跳上报失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
