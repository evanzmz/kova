import { NextResponse } from "next/server";
import { acceptWorkspaceInvite } from "@/server/domains/auth/service";
import { authErrorResponse, requireAuthUser } from "@/server/domains/auth/session";

export async function POST(
  _request: Request,
  context: { params: Promise<{ code: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { code } = await context.params;
    const result = await acceptWorkspaceInvite({ user, code });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return authErrorResponse(error, "接受邀请失败");
  }
}
