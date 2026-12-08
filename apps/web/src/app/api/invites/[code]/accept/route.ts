import { NextResponse } from "next/server";
import { requireAuthContext } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { acceptWorkspaceInvite } from "@/server/domains/auth/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> }
): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const { code } = await context.params;
    const result = await acceptWorkspaceInvite({ user: ctx.user, code });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return authErrorResponse(error, "接受邀请失败");
  }
}
