import { NextResponse } from "next/server";
import { readPiRuntimeInfo, readWorkbenchStore } from "@/server/domains/workbench/service";
import {
  authErrorResponse,
  listUserWorkspaceIds,
  requireAuthUser,
} from "@/server/domains/auth/session";
import { ensureSandboxReaperStarted } from "@/server/domains/sandboxes/service";
import type { WorkbenchStateResponse } from "@/types/workbench";

export async function GET(): Promise<NextResponse<WorkbenchStateResponse | { error: string }>> {
  try {
    const user = await requireAuthUser();
    ensureSandboxReaperStarted();

    const workspaceIds = await listUserWorkspaceIds(user.id);
    const [store, pi] = await Promise.all([
      readWorkbenchStore({ userId: user.id, workspaceIds }),
      readPiRuntimeInfo(workspaceIds[0]),
    ]);

    return NextResponse.json(
      { user, store, pi },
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
