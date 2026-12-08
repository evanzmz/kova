import { NextResponse } from "next/server";
import { listAllRuntimeMachinesAndTokens } from "@/server/domains/runtimes";
import { requireAuthContext } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const workspaceIds = Object.keys(ctx.rolesByWorkspace);
    const data = await listAllRuntimeMachinesAndTokens({
      userId: ctx.user.id,
      workspaceIds,
      rolesByWorkspace: ctx.rolesByWorkspace,
    });
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return authErrorResponse(error, "加载运行时列表失败");
  }
}
