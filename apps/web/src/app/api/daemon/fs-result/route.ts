import { NextResponse } from "next/server";
import { getRuntimeMachineMeta } from "@/server/domains/runtimes";
import { authenticateMachineDaemonRequest } from "@/server/infra/daemon-auth";
import { publishDaemonFsResult } from "@/server/infra/realtime";
import type { DaemonDirectoryBrowseResponse } from "@kova/protocol";

export async function POST(request: Request): Promise<NextResponse> {
  const auth = await authenticateMachineDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      machineId?: string;
      requestId?: string;
      result?: DaemonDirectoryBrowseResponse;
    };
    const machineId = body.machineId?.trim();
    const requestId = body.requestId?.trim();
    if (!machineId || !requestId || !body.result) {
      return NextResponse.json({ error: "缺少 machineId、requestId 或 result" }, { status: 400 });
    }

    const machine = await getRuntimeMachineMeta(machineId);
    if (!machine || machine.workspaceId !== auth.workspaceId) {
      return NextResponse.json({ error: "无权提交该节点的目录结果" }, { status: 403 });
    }

    await publishDaemonFsResult(requestId, body.result);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "提交目录浏览结果失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
