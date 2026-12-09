import { NextResponse } from "next/server";
import { requireInternalToolAuth } from "@/server/infra/daemon-auth";
import {
  createInternalTask,
  InternalToolError,
  listInternalTasks,
} from "@/server/domains/tools/service";

export async function GET(request: Request): Promise<NextResponse> {
  const guard = await requireInternalToolAuth(request, { connectorId: "workspace-ops" });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;

  try {
    const url = new URL(request.url);
    const tasks = await listInternalTasks(
      auth.workspaceId,
      {
        status: url.searchParams.get("status") ?? undefined,
        priority: url.searchParams.get("priority") ?? undefined,
        query: url.searchParams.get("query") ?? undefined,
        limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined,
      },
      auth.userId
    );
    return NextResponse.json({ tasks });
  } catch (error) {
    const status = error instanceof InternalToolError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "查询任务列表失败";
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const guard = await requireInternalToolAuth(request, {
    connectorId: "workspace-ops",
    permission: "task:create",
  });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;

  try {
    const body = (await request.json()) as {
      title?: string;
      description?: string;
      status?: string;
      priority?: string;
      dueDate?: string;
      assigneeName?: string;
      roomId?: string;
    };
    const task = await createInternalTask(
      auth.workspaceId,
      {
        title: body.title ?? "",
        description: body.description,
        status: body.status,
        priority: body.priority,
        dueDate: body.dueDate,
        assigneeName: body.assigneeName,
        roomId: body.roomId,
      },
      auth.userId
    );
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    const status =
      error instanceof InternalToolError
        ? error.statusCode
        : error instanceof Error &&
            "statusCode" in error &&
            typeof (error as { statusCode?: unknown }).statusCode === "number"
          ? (error as { statusCode: number }).statusCode
          : 500;
    const message = error instanceof Error ? error.message : "创建任务失败";
    return NextResponse.json({ error: message }, { status });
  }
}
