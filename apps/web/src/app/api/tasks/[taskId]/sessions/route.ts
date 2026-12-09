import { NextResponse } from "next/server";
import { requireAuthContext, requireTaskAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { createTaskSessionRecord } from "@/server/domains/tasks/repo";
import { resolveTaskSessionExecutor } from "@/server/domains/tasks/session-service";
import { publishWorkbenchEvent } from "@/server/infra/realtime";

export async function POST(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { taskId } = await context.params;
    const { meta } = await requireTaskAccess(ctx, taskId);

    const body = (await request.json()) as {
      title?: string;
      autoTransitionStatus?: boolean;
      agentId?: string | null;
      runtimeId?: string | null;
    };

    const executor = await resolveTaskSessionExecutor({
      ctx,
      workspaceId: meta.workspaceId,
      agentId: body.agentId,
      runtimeId: body.runtimeId,
    });

    const result = await createTaskSessionRecord(taskId, {
      title: body.title,
      autoTransitionStatus: Boolean(body.autoTransitionStatus),
      agentId: executor.agentId ?? undefined,
      agentName: executor.agentName,
      runtimeId: executor.runtimeId ?? undefined,
      createdByUserId: ctx.user.id,
      actor: { name: ctx.user.name, initial: ctx.user.avatarText },
    });

    await publishWorkbenchEvent({
      type: "task_session_created",
      userId: ctx.user.id,
      session: result.session,
      task: result.task,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建任务会话失败");
  }
}
