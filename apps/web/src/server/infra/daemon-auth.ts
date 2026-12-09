import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { sandboxInstances } from "@/db/schema";
import { getUserAuthSnapshot } from "@/server/domains/auth/authz-cache";
import { verifyRunJwt } from "@/server/domains/auth/jwt";
import { authenticateRuntimeToken } from "@/server/domains/runtimes";
import { getWorkspaceEnabledConnectorIds } from "@/server/domains/workspaces/service";
import {
  hasWorkspacePermission,
  TEAM_CAPTAIN_CONNECTOR_ID,
  type ExecutionSurface,
  type WorkspacePermission,
  type WorkspaceRole,
} from "@kova/protocol";
import { DEFAULT_LOCAL_USER_ID } from "@kova/storage";

export interface MachineDaemonAuthResult {
  authMode: "machine_token";
  tokenId: string;
  workspaceId: string;
  userId?: string;
  role?: WorkspaceRole;
}

export interface DaemonAuthResult {
  authMode: "machine_token" | "run_jwt";
  tokenId?: string;
  workspaceId: string;
  userId?: string;
  runId?: string;
  scopeType?: ExecutionSurface;
  scopeId?: string;
  roomId?: string;
  role?: WorkspaceRole;
  enabledConnectorIds?: string[];
}

function extractBearerToken(request: Request): string {
  const authHeader = request.headers.get("authorization") ?? "";
  return authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
}

/**
 * Authenticates daemon control-plane transport (`/api/daemon/*`).
 * Strictly accepts long-lived machine runtime tokens (`mrt_...`) and rejects Run-Scoped JWTs.
 */
export async function authenticateMachineDaemonRequest(
  request: Request
): Promise<MachineDaemonAuthResult | null> {
  const token = extractBearerToken(request);
  if (!token) return null;

  const auth = await authenticateRuntimeToken(token);
  if (!auth) return null;

  const [sandbox] = await db
    .select({ userId: sandboxInstances.userId })
    .from(sandboxInstances)
    .where(eq(sandboxInstances.tokenId, auth.tokenId))
    .limit(1);

  const userId = sandbox?.userId ?? auth.ownerUserId;
  let role: WorkspaceRole | undefined;
  if (userId && userId !== DEFAULT_LOCAL_USER_ID) {
    const snapshot = await getUserAuthSnapshot(userId);
    role = snapshot?.roles[auth.workspaceId];
  } else if (userId === DEFAULT_LOCAL_USER_ID) {
    role = "owner";
  }

  return {
    authMode: "machine_token",
    tokenId: auth.tokenId,
    workspaceId: auth.workspaceId,
    userId,
    role,
  };
}

/**
 * Authenticates internal MCP tool calls (`/api/internal/tools/*`).
 * Accepts short-lived Run-Scoped JWTs (`KOVA_RUN_JWT`, verified against live workspace membership)
 * as well as legacy/machine `mrt_` tokens.
 */
export async function authenticateDaemonRequest(
  request: Request
): Promise<DaemonAuthResult | null> {
  const token = extractBearerToken(request);
  if (!token) return null;

  const runClaims = await verifyRunJwt(token);
  if (runClaims) {
    let liveRole: WorkspaceRole | undefined;
    if (runClaims.userId === DEFAULT_LOCAL_USER_ID) {
      liveRole = runClaims.role;
    } else {
      const snapshot = await getUserAuthSnapshot(runClaims.userId);
      liveRole = snapshot?.roles[runClaims.workspaceId];
      if (!liveRole) {
        return null;
      }
    }

    return {
      authMode: "run_jwt",
      workspaceId: runClaims.workspaceId,
      userId: runClaims.userId,
      runId: runClaims.runId,
      scopeType: runClaims.scopeType,
      scopeId: runClaims.scopeId,
      roomId: runClaims.roomId,
      role: liveRole,
      enabledConnectorIds: runClaims.enabledConnectorIds,
    };
  }

  return authenticateMachineDaemonRequest(request);
}

/**
 * Validates Run-Scoped JWT / daemon authentication together with connector enablement,
 * optional RBAC permission, and optional `room_thread` scope pinning for internal tool routes.
 */
export async function requireInternalToolAuth(
  request: Request,
  options?: {
    connectorId?: string;
    permission?: WorkspacePermission;
    requireThreadScopeMatch?: string;
  }
): Promise<{ ok: true; auth: DaemonAuthResult } | { ok: false; response: NextResponse }> {
  const auth = await authenticateDaemonRequest(request);
  if (!auth) {
    return {
      ok: false,
      response: NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 }),
    };
  }

  if (options?.permission) {
    if (!auth.role || !hasWorkspacePermission(auth.role, options.permission)) {
      return {
        ok: false,
        response: NextResponse.json({ error: "当前执行身份缺少执行该工具的权限" }, { status: 403 }),
      };
    }
  }

  if (options?.connectorId) {
    if (
      auth.authMode === "run_jwt" &&
      auth.enabledConnectorIds !== undefined &&
      !auth.enabledConnectorIds.includes(options.connectorId)
    ) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: `当前运行未启用连接器「${options.connectorId}」` },
          { status: 403 }
        ),
      };
    }

    if (options.connectorId !== TEAM_CAPTAIN_CONNECTOR_ID) {
      const wsConnectors = await getWorkspaceEnabledConnectorIds(auth.workspaceId);
      if (!wsConnectors.includes(options.connectorId)) {
        return {
          ok: false,
          response: NextResponse.json(
            { error: `工作区已禁用连接器「${options.connectorId}」` },
            { status: 403 }
          ),
        };
      }
    }
  }

  if (
    options?.requireThreadScopeMatch &&
    auth.authMode === "run_jwt" &&
    (auth.scopeType !== "room_thread" || auth.scopeId !== options.requireThreadScopeMatch)
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Run JWT 无权跨 Thread 操作协作任务板" },
        { status: 403 }
      ),
    };
  }

  return { ok: true, auth };
}
