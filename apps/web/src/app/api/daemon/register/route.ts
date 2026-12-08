import { NextResponse } from "next/server";
import { authenticateDaemonRequest } from "@/server/infra/daemon-auth";
import { registerDaemonMachine, type ProbedCliPayload } from "@/server/domains/runtimes";

const registrationFields = [
  "machineId",
  "sandboxId",
  "name",
  "hostname",
  "os",
  "arch",
  "cwd",
  "cliVersion",
] as const;

type RegistrationBody = Partial<Record<(typeof registrationFields)[number], string>> & {
  kind?: "local" | "cloud-sandbox";
  clis?: ProbedCliPayload[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isOptionalText(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isCliEntry(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.provider === "string" &&
    value.provider.trim().length > 0 &&
    typeof value.binaryPath === "string" &&
    value.binaryPath.trim().length > 0 &&
    isOptionalText(value.displayName) &&
    isOptionalText(value.version) &&
    isOptionalText(value.defaultModel) &&
    (value.models === undefined || Array.isArray(value.models))
  );
}

function isRegistrationBody(value: unknown): value is RegistrationBody {
  return (
    isRecord(value) &&
    registrationFields.every((field) => isOptionalText(value[field])) &&
    (value.kind === undefined || value.kind === "local" || value.kind === "cloud-sandbox") &&
    (value.clis === undefined || (Array.isArray(value.clis) && value.clis.every(isCliEntry)))
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  const auth = await authenticateDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  try {
    const body: unknown = await request.json().catch(() => null);
    if (!isRegistrationBody(body)) {
      return NextResponse.json({ error: "无效的运行时注册参数" }, { status: 400 });
    }

    const kind = body.kind === "cloud-sandbox" ? "cloud-sandbox" : "local";

    const result = await registerDaemonMachine({
      workspaceId: auth.workspaceId,
      tokenId: auth.tokenId,
      machineId: body.machineId,
      kind,
      sandboxId: body.sandboxId?.trim() || undefined,
      name: body.name,
      hostname: body.hostname?.trim() || "local-machine",
      os: body.os?.trim() || "unknown",
      arch: body.arch?.trim() || "unknown",
      cwd: body.cwd?.trim() || ".",
      cliVersion: body.cliVersion?.trim() || "0.1.0",
      clis: body.clis ?? [],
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
