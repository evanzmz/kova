import { NextResponse } from "next/server";
import { TEAM_CAPTAIN_CONNECTOR_ID } from "@kova/protocol";
import { requireInternalToolAuth } from "@/server/infra/daemon-auth";
import {
  getTeamBoardSnapshot,
  TeamOrchestrationError,
} from "@/server/domains/rooms/team-orchestrator";

export async function GET(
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
  const url = new URL(request.url);
  const taskId = url.searchParams.get("taskId") ?? undefined;
  const includeFullOutput = url.searchParams.get("includeFullOutput") === "1";

  try {
    const board = await getTeamBoardSnapshot({
      workspaceId: auth.workspaceId,
      threadId,
      taskRef: taskId,
      includeFullOutput,
    });
    return NextResponse.json(board);
  } catch (error) {
    const status = error instanceof TeamOrchestrationError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "获取任务板失败";
    return NextResponse.json({ error: message }, { status });
  }
}
