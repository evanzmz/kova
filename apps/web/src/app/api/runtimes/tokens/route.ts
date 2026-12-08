import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { createRuntimeTokenRecord } from "@/server/domains/runtimes";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as { workspaceId?: string; name?: string };
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const result = await createRuntimeTokenRecord(workspaceId, body.name);
    await publishWorkbenchEvent({ type: "runtimes_changed", workspaceId });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "签发连接凭证失败");
  }
}
