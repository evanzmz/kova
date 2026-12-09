import { NextResponse } from "next/server";
import { requireInternalToolAuth } from "@/server/infra/daemon-auth";
import {
  getInternalTaskDetail,
  InternalToolError,
  updateInternalTask,
} from "@/server/domains/tools/service";

export async function GET(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  const guard = await requireInternalToolAuth(request, { connectorId: "workspace-ops" });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;

  try {
    const { taskId } = await context.params;
    const task = await getInternalTaskDetail(
      auth.workspaceId,
      decodeURIComponent(taskId),
      auth.userId
    );
    return NextResponse.json({ task });
  } catch (error) {
    const status = error instanceof InternalToolError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "查询任务详情失败";
    return NextResponse.json({ error: message }, { status });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  const guard = await requireInternalToolAuth(request, {
    connectorId: "workspace-ops",
    permission: "task:update",
  });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;

  try {
    const { taskId } = await context.params;
    const body = (await request.json()) as {
      title?: string;
      description?: string;
      status?: string;
      priority?: string;
      dueDate?: string;
      assigneeName?: string;
    };
    const task = await updateInternalTask(auth.workspaceId, decodeURIComponent(taskId), body, {
      userId: auth.userId,
      role: auth.role,
    });
    return NextResponse.json({ task });
  } catch (error) {
    const status =
      error instanceof InternalToolError
        ? error.statusCode
        : error instanceof Error &&
            "statusCode" in error &&
            typeof (error as { statusCode?: unknown }).statusCode === "number"
          ? (error as { statusCode: number }).statusCode
          : 500;
    const message = error instanceof Error ? error.message : "更新任务失败";
    return NextResponse.json({ error: message }, { status });
  }
}
