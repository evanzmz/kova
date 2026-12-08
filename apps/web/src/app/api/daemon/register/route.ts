import { NextResponse } from "next/server";
import { authenticateMachineDaemonRequest } from "@/server/infra/daemon-auth";
import { registerDaemonMachine, type ProbedCliPayload } from "@/server/domains/runtimes";

export async function POST(request: Request): Promise<NextResponse> {
  const auth = await authenticateMachineDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      machineId?: string;
      kind?: "local" | "cloud-sandbox";
      sandboxId?: string;
      name?: string;
      hostname?: string;
      os?: string;
      arch?: string;
      cwd?: string;
      cliVersion?: string;
      clis?: ProbedCliPayload[];
    };

    const kind = body.kind === "cloud-sandbox" ? "cloud-sandbox" : "local";

    const result = await registerDaemonMachine({
      workspaceId: auth.workspaceId,
      tokenId: auth.tokenId,
      ownerUserId: auth.userId,
      machineId: body.machineId,
      kind,
      sandboxId: body.sandboxId?.trim() || undefined,
      name: body.name,
      hostname: body.hostname?.trim() || "local-machine",
      os: body.os?.trim() || "unknown",
      arch: body.arch?.trim() || "unknown",
      cwd: body.cwd?.trim() || ".",
      cliVersion: body.cliVersion?.trim() || "0.1.0",
      clis: Array.isArray(body.clis) ? body.clis : [],
    });

    return NextResponse.json(
      {
        machineId: result.machineId,
        workspaceId: auth.workspaceId,
        runtimes: result.runtimes,
      },
      { status: 200 }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "注册本地运行时失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
