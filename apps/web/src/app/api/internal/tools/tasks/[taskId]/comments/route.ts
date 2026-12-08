import { NextResponse } from "next/server";
import { authenticateDaemonRequest } from "@/server/infra/daemon-auth";
import { addInternalTaskComment, InternalToolError } from "@/server/domains/tools/service";

export async function POST(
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
      content?: string;
      authorName?: string;
    };
    const result = await addInternalTaskComment(auth.workspaceId, decodeURIComponent(taskId), {
      content: body.content ?? "",
      authorName: body.authorName,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const status = error instanceof InternalToolError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "添加任务评论失败";
    return NextResponse.json({ error: message }, { status });
  }
}
