import { NextResponse } from "next/server";
import { registerUserWithEmail } from "@/server/domains/auth/service";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
      name?: string;
      inviteCode?: string;
    };
    const result = await registerUserWithEmail({
      email: body.email ?? "",
      password: body.password ?? "",
      name: body.name ?? "",
      inviteCode: body.inviteCode,
      userAgent: request.headers.get("user-agent") ?? undefined,
    });
    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error, "注册失败");
  }
}
