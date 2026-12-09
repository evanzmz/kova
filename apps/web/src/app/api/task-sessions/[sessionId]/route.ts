import { NextResponse } from "next/server";
import { requireAuthContext, requireTaskSessionAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { updateTaskSessionRuntime } from "@/server/domains/runtimes";
import {
  deleteEmptyTaskSessionRecord,
  getTaskSessionWithTask,
  hydrateTaskById,
} from "@/server/domains/tasks/repo";
import {
  resolveTaskSessionExecutor,
  softDeleteTaskSession,
} from "@/server/domains/tasks/session-service";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { sessionId } = await context.params;
    const body = (await request.json()) as {
      runtimeId?: string | null;
      agentId?: string | null;
    };
    const { session } = await requireTaskSessionAccess(ctx, sessionId);

    const executor = await resolveTaskSessionExecutor({
      ctx,
      workspaceId: session.workspaceId,
      agentId: body.agentId,
      runtimeId: body.runtimeId,
    });

    await updateTaskSessionRuntime(sessionId, executor.runtimeId, {
      agentId: executor.agentId,
      agentName: executor.agentName,
    });
    const updated = await getTaskSessionWithTask(sessionId);
    return NextResponse.json({ session: updated?.session });
  } catch (error) {
    return authErrorResponse(error, "切换会话运行时失败");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { sessionId } = await context.params;
    await requireTaskSessionAccess(ctx, sessionId);

    const softMode = new URL(request.url).searchParams.get("soft") === "true";
    if (softMode) {
      const result = await softDeleteTaskSession({ sessionId, userId: ctx.user.id });
      return NextResponse.json({
        ok: true,
        deleted: result.deleted,
        softDeleted: true,
        taskId: result.taskId,
        sessionId,
      });
    }

    const result = await deleteEmptyTaskSessionRecord(sessionId);
    const updatedTask =
      result.deleted && result.taskId ? await hydrateTaskById(result.taskId) : undefined;
    return NextResponse.json({ deleted: result.deleted, task: updatedTask });
  } catch (error) {
    return authErrorResponse(error, "删除任务会话失败");
  }
}
