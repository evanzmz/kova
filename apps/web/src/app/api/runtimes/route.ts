import { NextResponse } from "next/server";
import { listAllRuntimeMachinesAndTokens } from "@/server/domains/runtimes";
import {
  authErrorResponse,
  listUserWorkspaceIds,
  requireAuthUser,
} from "@/server/domains/auth/session";

export async function GET(): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const workspaceIds = await listUserWorkspaceIds(user.id);
    const data = await listAllRuntimeMachinesAndTokens({ userId: user.id, workspaceIds });
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return authErrorResponse(error, "加载运行时列表失败");
  }
}
