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
      summary?: string;
      tasks?: TeamPlanTaskInput[];
    };
    const result = await addAndDispatchTeamTasksFromCaptain({
      workspaceId: auth.workspaceId,
      threadId,
      summary: body.summary,
      tasks: Array.isArray(body.tasks) ? body.tasks : [],
      isInitialPlan: true,
    });
    return NextResponse.json(result);
  } catch (error) {
    const status = error instanceof TeamOrchestrationError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "提交协作计划失败";
    return NextResponse.json({ error: message }, { status });
  }
}
