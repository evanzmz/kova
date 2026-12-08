import { NextResponse } from "next/server";
import { loginUserWithEmail } from "@/server/domains/auth/service";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
      inviteCode?: string;
    };
    const result = await loginUserWithEmail({
      email: body.email ?? "",
      password: body.password ?? "",
      inviteCode: body.inviteCode,
      userAgent: request.headers.get("user-agent") ?? undefined,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return authErrorResponse(error, "登录失败");
  }
}
