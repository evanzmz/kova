import { NextResponse } from "next/server";
import { authenticateDaemonRequest } from "@/server/infra/daemon-auth";
import {
  getInternalTaskDetail,
  InternalToolError,
  updateInternalTask,
} from "@/server/domains/tools/service";

export async function GET(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  const auth = await authenticateDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  try {
    const { taskId } = await context.params;
    const task = await getInternalTaskDetail(auth.workspaceId, decodeURIComponent(taskId));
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
  const auth = await authenticateDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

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
    const task = await updateInternalTask(auth.workspaceId, decodeURIComponent(taskId), body);
    return NextResponse.json({ task });
  } catch (error) {
    const status = error instanceof InternalToolError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "更新任务失败";
    return NextResponse.json({ error: message }, { status });
  }
}
