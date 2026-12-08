import { NextResponse } from "next/server";
import {
  requireAuthContext,
  requireTaskAccess,
  requireTaskSessionAccess,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { addTaskAssetRecord } from "@/server/domains/tasks/repo";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import type { TaskAssetKind } from "@/types/workbench";

const VALID_KINDS = new Set<TaskAssetKind>(["file", "snippet", "note", "link"]);

export async function POST(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { taskId } = await context.params;
    await requireTaskAccess(ctx, taskId);

    const body = (await request.json()) as {
      sessionId?: string;
      kind?: TaskAssetKind;
      title?: string;
      pathOrUrl?: string;
      content?: string;
      sourceTool?: string;
    };

    const cleanSessionId = body.sessionId?.trim();
    if (cleanSessionId) {
      const { session } = await requireTaskSessionAccess(ctx, cleanSessionId);
      if (session.taskId !== taskId) {
        return NextResponse.json({ error: "目标会话不属于当前任务" }, { status: 400 });
      }
    }

    const title = body.title?.trim();
    if (!title) {
      return NextResponse.json({ error: "资产标题不能为空" }, { status: 400 });
    }

    const kind: TaskAssetKind = body.kind && VALID_KINDS.has(body.kind) ? body.kind : "note";

    const result = await addTaskAssetRecord(taskId, {
      sessionId: cleanSessionId || undefined,
      kind,
      title,
      pathOrUrl: body.pathOrUrl,
      content: body.content,
      sourceTool: body.sourceTool,
      actor: { name: ctx.user.name, initial: ctx.user.avatarText },
    });

    await publishWorkbenchEvent({
      type: "task_asset_added",
      task: result.task,
      asset: result.asset,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "添加任务资产失败");
  }
}
