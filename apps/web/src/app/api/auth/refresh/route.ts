import { NextResponse } from "next/server";
import { authErrorResponse, refreshAuthSessionFromCookies } from "@/server/domains/auth/session";

export async function POST(): Promise<NextResponse> {
  try {
    const ctx = await refreshAuthSessionFromCookies();
    if (!ctx) {
      return NextResponse.json({ error: "会话已失效，请重新登录" }, { status: 401 });
    }
    return NextResponse.json(
      {
        ok: true,
        user: ctx.user,
        rolesByWorkspace: ctx.rolesByWorkspace,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return authErrorResponse(error, "刷新登录凭证失败");
  }
}
