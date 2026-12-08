import { NextResponse } from "next/server";
import { updateTaskSessionRuntime } from "@/server/domains/runtimes";
import {
  deleteEmptyTaskSessionRecord,
  getTaskSessionWithTask,
  hydrateTaskById,
} from "@/server/domains/tasks/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { sessionId } = await context.params;
    const body = (await request.json()) as { runtimeId?: string | null };
    const loaded = await getTaskSessionWithTask(sessionId);
    if (!loaded) {
      return NextResponse.json({ error: "任务会话不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, loaded.task.workspaceId);

    await updateTaskSessionRuntime(sessionId, body.runtimeId ?? null);
    const updated = await getTaskSessionWithTask(sessionId);
    return NextResponse.json({ session: updated?.session });
  } catch (error) {
    return authErrorResponse(error, "切换会话运行时失败");
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ sessionId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { sessionId } = await context.params;
    const loaded = await getTaskSessionWithTask(sessionId);
    if (!loaded) {
      return NextResponse.json({ deleted: false });
    }
    await requireWorkspaceMember(user.id, loaded.task.workspaceId);

    const result = await deleteEmptyTaskSessionRecord(sessionId);
    const updatedTask =
      result.deleted && result.taskId ? await hydrateTaskById(result.taskId) : undefined;
    return NextResponse.json({ deleted: result.deleted, task: updatedTask });
  } catch (error) {
    return authErrorResponse(error, "清理空任务会话失败");
  }
}
