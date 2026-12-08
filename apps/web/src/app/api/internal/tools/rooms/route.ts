import { NextResponse } from "next/server";
import { requireInternalToolAuth } from "@/server/infra/daemon-auth";
import { InternalToolError, listInternalRooms } from "@/server/domains/tools/service";

export async function GET(request: Request): Promise<NextResponse> {
  const guard = await requireInternalToolAuth(request, { connectorId: "workspace-ops" });
  if (!guard.ok) {
    return guard.response;
  }
  const { auth } = guard;

  try {
    const rooms = await listInternalRooms(auth.workspaceId, auth.userId);
    return NextResponse.json({ rooms });
  } catch (error) {
    const status = error instanceof InternalToolError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "查询群聊列表失败";
    return NextResponse.json({ error: message }, { status });
  }
}
