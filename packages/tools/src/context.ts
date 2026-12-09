import type { KovaToolContext } from "./types.js";

export function parseEnabledConnectorIdsFromEnv(
  env: NodeJS.ProcessEnv = process.env
): string[] | undefined {
  const raw = env.KOVA_ENABLED_CONNECTORS;
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*") return undefined;
  if (trimmed === "__none__") return [];
  return trimmed
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function readOptionalEnv(name: string, env: NodeJS.ProcessEnv): string | undefined {
  const val = env[name]?.trim();
  if (!val || val === "__none__") return undefined;
  return val;
}

export function buildKovaToolContextFromEnv(env: NodeJS.ProcessEnv = process.env): KovaToolContext {
  return {
    serverUrl: readOptionalEnv("KOVA_SERVER_URL", env),
    runtimeToken: readOptionalEnv("KOVA_RUNTIME_TOKEN", env),
    runToken: readOptionalEnv("KOVA_RUN_JWT", env),
    workspaceId: readOptionalEnv("KOVA_WORKSPACE_ID", env),
    scopeType: readOptionalEnv("KOVA_SCOPE_TYPE", env),
    scopeId: readOptionalEnv("KOVA_SCOPE_ID", env),
    roomId: readOptionalEnv("KOVA_ROOM_ID", env),
    taskId: readOptionalEnv("KOVA_TASK_ID", env),
    enabledConnectorIds: parseEnabledConnectorIdsFromEnv(env),
    userVolumeDir: readOptionalEnv("KOVA_USER_VOLUME_DIR", env) || "/kova/user",
    workspaceVolumeDir: readOptionalEnv("KOVA_WORKSPACE_VOLUME_DIR", env) || "/kova/workspace",
  };
}

export function resolveActiveRoomId(ctx: KovaToolContext): string | undefined {
  const explicit = ctx.roomId?.trim();
  if (explicit) return explicit;
  if (ctx.scopeType === "room" && ctx.scopeId?.trim()) {
    return ctx.scopeId.trim();
  }
  return undefined;
}

export function isTeamCaptainContext(ctx: KovaToolContext): boolean {
  return Boolean(
    ctx.scopeType === "room_thread" && ctx.enabledConnectorIds?.includes("team-captain")
  );
}

export function isTeamWorkerContext(ctx: KovaToolContext): boolean {
  return ctx.scopeType === "room_team_task";
}
