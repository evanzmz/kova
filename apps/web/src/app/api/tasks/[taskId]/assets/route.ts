import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { addTaskAssetRecord, getTaskWorkspaceId } from "@/server/domains/tasks/repo";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import type { TaskAssetKind } from "@/types/workbench";

const VALID_KINDS = new Set<TaskAssetKind>(["file", "snippet", "note", "link"]);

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
      sessionId?: string;
      kind?: TaskAssetKind;
      title?: string;
      pathOrUrl?: string;
      content?: string;
      sourceTool?: string;
    };

    const title = body.title?.trim();
    if (!title) {
      return NextResponse.json({ error: "资产标题不能为空" }, { status: 400 });
    }

    const kind: TaskAssetKind = body.kind && VALID_KINDS.has(body.kind) ? body.kind : "note";

    const result = await addTaskAssetRecord(taskId, {
      sessionId: body.sessionId,
      kind,
      title,
      pathOrUrl: body.pathOrUrl,
      content: body.content,
      sourceTool: body.sourceTool,
      actor: { name: user.name, initial: user.avatarText },
    });

    await publishWorkbenchEvent({
      type: "task_asset_added",
      task: result.task,
      asset: result.asset,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "保存资产失败");
  }
}
