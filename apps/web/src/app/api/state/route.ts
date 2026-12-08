import { NextResponse } from "next/server";
import { readPiRuntimeInfo, readWorkbenchStore } from "@/server/domains/workbench/service";
import { requireAuthContext } from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { ensureSandboxReaperStarted } from "@/server/domains/sandboxes/service";
import type { WorkbenchStateResponse } from "@/types/workbench";

export async function GET(
  request: Request
): Promise<NextResponse<WorkbenchStateResponse | { error: string }>> {
  try {
    const ctx = await requireAuthContext(request);
    ensureSandboxReaperStarted();

    const workspaceIds = Object.keys(ctx.rolesByWorkspace);
    const [store, pi] = await Promise.all([
      readWorkbenchStore({
        userId: ctx.user.id,
        workspaceIds,
        rolesByWorkspace: ctx.rolesByWorkspace,
      }),
      readPiRuntimeInfo(workspaceIds[0], ctx.user.id),
    ]);

    return NextResponse.json(
      { user: ctx.user, store, pi },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    return authErrorResponse(error, "加载工作台状态失败");
  }
}
