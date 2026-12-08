import { NextResponse } from "next/server";
import { TEAM_CAPTAIN_CONNECTOR_ID } from "@kova/protocol";
import { requireInternalToolAuth } from "@/server/infra/daemon-auth";
import { retryTeamTask, TeamOrchestrationError } from "@/server/domains/rooms/team-orchestrator";

export async function POST(
  request: Request,
  context: { params: Promise<{ threadId: string; taskId: string }> }
): Promise<NextResponse> {
  const { threadId, taskId } = await context.params;
  const guard = await requireInternalToolAuth(request, {
    connectorId: TEAM_CAPTAIN_CONNECTOR_ID,
    requireThreadScopeMatch: threadId,
  });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      feedback?: string;
      reassignHandle?: string;
    };
    const task = await retryTeamTask({
      workspaceId: auth.workspaceId,
      threadId,
      taskRef: taskId,
      feedback: body.feedback,
      reassignHandle: body.reassignHandle,
      byUser: false,
    });
    return NextResponse.json({ task });
  } catch (error) {
    const status = error instanceof TeamOrchestrationError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "重试子任务失败";
    return NextResponse.json({ error: message }, { status });
  }
}
