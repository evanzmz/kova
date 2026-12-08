import { NextResponse } from "next/server";
import { authenticateDaemonRequest } from "@/server/infra/daemon-auth";
import { getInternalWorkspaceOverview, InternalToolError } from "@/server/domains/tools/service";

export async function GET(request: Request): Promise<NextResponse> {
  const auth = await authenticateDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  try {
    const overview = await getInternalWorkspaceOverview(auth.workspaceId, auth.userId);
    return NextResponse.json(overview);
  } catch (error) {
    const status = error instanceof InternalToolError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "查询工作区概览失败";
    return NextResponse.json({ error: message }, { status });
  }
}
