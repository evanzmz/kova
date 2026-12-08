import { NextResponse } from "next/server";
import { requireAuthContext, requireTaskAccess } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { addTaskCommentRecord } from "@/server/domains/tasks/repo";
import { publishWorkbenchEvent } from "@/server/infra/realtime";

export async function POST(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { taskId } = await context.params;
    await requireTaskAccess(ctx, taskId);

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
      authorName: body.authorName || ctx.user.name,
      actor: { name: ctx.user.name, initial: ctx.user.avatarText },
    });

    await publishWorkbenchEvent({ type: "task_updated", task: result.task });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "发表评论失败");
  }
}
