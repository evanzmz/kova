import { NextResponse } from "next/server";
import { authenticateDaemonRequest } from "@/server/infra/daemon-auth";
import { cancelTeamTask, TeamOrchestrationError } from "@/server/domains/rooms/team-orchestrator";

export async function POST(
  request: Request,
  context: { params: Promise<{ threadId: string; taskId: string }> }
): Promise<NextResponse> {
  const auth = await authenticateDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  const { threadId, taskId } = await context.params;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      reason?: string;
    };
    const task = await cancelTeamTask({
      workspaceId: auth.workspaceId,
      threadId,
      taskRef: taskId,
      reason: body.reason,
    });
    return NextResponse.json({ task });
  } catch (error) {
    const status = error instanceof TeamOrchestrationError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "取消子任务失败";
    return NextResponse.json({ error: message }, { status });
  }
}
