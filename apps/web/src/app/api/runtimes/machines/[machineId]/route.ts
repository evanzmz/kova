import { NextResponse } from "next/server";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import {
  deleteRuntimeMachineRecord,
  getRuntimeMachineWorkspaceId,
} from "@/server/domains/runtimes";
import {
  authErrorResponse,
  requireAuthUser,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ machineId: string }> }
): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const { machineId } = await context.params;
    const workspaceId = await getRuntimeMachineWorkspaceId(machineId);
    if (!workspaceId) {
      return NextResponse.json({ error: "节点不存在" }, { status: 404 });
    }
    await requireWorkspaceMember(user.id, workspaceId);

    const deleted = await deleteRuntimeMachineRecord(machineId);
    await publishWorkbenchEvent({
      type: "runtimes_changed",
      workspaceId: deleted.workspaceId,
      machineId,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "移除机器失败");
  }
}
