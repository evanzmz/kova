import { NextResponse } from "next/server";
import { previewWorkspaceInvite } from "@/server/domains/auth/service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ code: string }> }
): Promise<NextResponse> {
  const { code } = await context.params;
  const invite = await previewWorkspaceInvite(code);
  if (!invite) {
    return NextResponse.json({ error: "邀请链接不存在" }, { status: 404 });
  }
  return NextResponse.json({ invite }, { headers: { "Cache-Control": "no-store" } });
}
