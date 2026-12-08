import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { createTaskSessionRecord, getTaskWorkspaceId } from "@/server/domains/tasks/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function POST(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { taskId } = await context.params;
    const workspaceId = await getTaskWorkspaceId(taskId);
    if (!workspaceId) {
      return NextResponse.json({ error: "任务不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    let body: { title?: string; autoTransitionStatus?: boolean; runtimeId?: string } = {};
    try {
      body = (await request.json()) as {
        title?: string;
        autoTransitionStatus?: boolean;
        runtimeId?: string;
      };
    } catch {
      // Optional JSON body
    }

    const result = await createTaskSessionRecord(taskId, {
      title: body.title,
      autoTransitionStatus: Boolean(body.autoTransitionStatus),
      runtimeId: body.runtimeId,
      actor: { name: user.name, initial: user.avatarText },
    });

    await publishWorkbenchEvent({
      type: "task_session_created",
      session: result.session,
      task: result.task,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "创建任务会话失败");
  }
}
