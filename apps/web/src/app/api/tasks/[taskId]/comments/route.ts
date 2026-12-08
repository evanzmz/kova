import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { addTaskCommentRecord, getTaskWorkspaceId } from "@/server/domains/tasks/repo";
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

    const body = (await request.json()) as {
      content?: string;
      authorName?: string;
    };

    const content = body.content?.trim();
    if (!content) {
      return NextResponse.json({ error: "评论内容不能为空" }, { status: 400 });
    }

    const result = await addTaskCommentRecord(taskId, {
      content,
      authorName: body.authorName || user.name,
      actor: { name: user.name, initial: user.avatarText },
    });

    await publishWorkbenchEvent({ type: "task_updated", task: result.task });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "发表评论失败");
  }
}
