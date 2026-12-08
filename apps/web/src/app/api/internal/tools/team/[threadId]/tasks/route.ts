import { NextResponse } from "next/server";
import { TEAM_CAPTAIN_CONNECTOR_ID } from "@kova/protocol";
import { requireInternalToolAuth } from "@/server/infra/daemon-auth";
import {
  addAndDispatchTeamTasksFromCaptain,
  TeamOrchestrationError,
  type TeamPlanTaskInput,
} from "@/server/domains/rooms/team-orchestrator";

export async function POST(
  request: Request,
  context: { params: Promise<{ threadId: string }> }
): Promise<NextResponse> {
  const { threadId } = await context.params;
  const guard = await requireInternalToolAuth(request, {
    connectorId: TEAM_CAPTAIN_CONNECTOR_ID,
    requireThreadScopeMatch: threadId,
  });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;
  try {
    const body = (await request.json()) as {
      tasks?: TeamPlanTaskInput[];
    };
    const result = await addAndDispatchTeamTasksFromCaptain({
      workspaceId: auth.workspaceId,
      threadId,
      tasks: Array.isArray(body.tasks) ? body.tasks : [],
      isInitialPlan: false,
    });
    return NextResponse.json(result);
  } catch (error) {
    const status = error instanceof TeamOrchestrationError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "追加协作子任务失败";
    return NextResponse.json({ error: message }, { status });
  }
}
