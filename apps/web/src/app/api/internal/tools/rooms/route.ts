import { NextResponse } from "next/server";
import { authenticateDaemonRequest } from "@/server/infra/daemon-auth";
import { InternalToolError, listInternalRooms } from "@/server/domains/tools/service";

export async function GET(request: Request): Promise<NextResponse> {
  const auth = await authenticateDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  try {
    const rooms = await listInternalRooms(auth.workspaceId, auth.userId);
    return NextResponse.json({ rooms });
  } catch (error) {
    const status = error instanceof InternalToolError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "查询群聊列表失败";
    return NextResponse.json({ error: message }, { status });
  }
}
