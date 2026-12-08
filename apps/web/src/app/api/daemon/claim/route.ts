import { NextResponse } from "next/server";
import { authenticateDaemonRequest } from "@/server/infra/daemon-auth";
import { claimNextAgentRunForMachine } from "@/server/domains/runtimes";

export async function POST(request: Request): Promise<NextResponse> {
  const auth = await authenticateDaemonRequest(request);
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
    return NextResponse.json({ run });
  } catch (error) {
    const message = error instanceof Error ? error.message : "认领执行任务失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
