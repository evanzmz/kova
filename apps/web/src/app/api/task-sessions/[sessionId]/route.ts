import { NextResponse } from "next/server";
import {
  assertAccessibleRuntime,
  requireAuthContext,
  requireTaskSessionAccess,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { updateTaskSessionRuntime } from "@/server/domains/runtimes";
import {
  deleteEmptyTaskSessionRecord,
  getTaskSessionWithTask,
  hydrateTaskById,
} from "@/server/domains/tasks/repo";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { sessionId } = await context.params;
    const body = (await request.json()) as { runtimeId?: string | null };
    const { session } = await requireTaskSessionAccess(ctx, sessionId);

    if (body.runtimeId) {
      await assertAccessibleRuntime(ctx, session.workspaceId, body.runtimeId);
    }

    await updateTaskSessionRuntime(sessionId, body.runtimeId ?? null);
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

    const result = await deleteEmptyTaskSessionRecord(sessionId);
    const updatedTask =
      result.deleted && result.taskId ? await hydrateTaskById(result.taskId) : undefined;
    return NextResponse.json({ deleted: result.deleted, task: updatedTask });
  } catch (error) {
    return authErrorResponse(error, "清理空任务会话失败");
  }
}
