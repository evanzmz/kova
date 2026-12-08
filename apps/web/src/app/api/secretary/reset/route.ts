import { NextResponse } from "next/server";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";
import { resetSecretaryThread } from "@/server/domains/secretary/service";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as { workspaceId?: string };
    const workspaceId = body.workspaceId?.trim();
    if (!workspaceId) {
      return NextResponse.json({ error: "缺少 workspaceId" }, { status: 400 });
    }
    await requireWorkspaceMember(user.id, workspaceId);
    await resetSecretaryThread(workspaceId, user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "重置 Kova 对话失败");
  }
}
