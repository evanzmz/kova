import { createHash } from "node:crypto";
import { jwtVerify, SignJWT, type JWTPayload } from "jose";
import type { ExecutionSurface, WorkspaceRole } from "@kova/protocol";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
export const RUN_TOKEN_TTL_SECONDS = 30 * 60; // 30 minutes

const JWT_ISSUER = "kova";
const WEB_AUDIENCE = "kova:web";
const TOOLS_AUDIENCE = "kova:tools";

let warnedFallbackJwtSecret = false;

function getJwtSecretKey(): Uint8Array {
  const raw = process.env.KOVA_JWT_SECRET?.trim();
  if (raw && raw.length >= 16) {
    return new TextEncoder().encode(raw);
  }

  if (!warnedFallbackJwtSecret) {
    warnedFallbackJwtSecret = true;
    console.warn(
      "[auth/jwt] KOVA_JWT_SECRET is not set; using deterministic local development key derivation. Set KOVA_JWT_SECRET (>=16 chars) in .env for production."
    );
  }

  const seed = `kova-jwt-dev-key::${process.env.KOVA_ENCRYPTION_KEY ?? ""}::${process.env.DATABASE_URL ?? "postgresql://localhost:5432/kova"}`;
  return new Uint8Array(createHash("sha256").update(seed, "utf8").digest());
}

export interface AccessJwtClaims {
  userId: string;
  sessionId: string;
  tokenVersion: number;
}

export interface RunJwtClaims {
  userId: string;
  workspaceId: string;
  runId: string;
  scopeType: ExecutionSurface;
  scopeId: string;
  roomId?: string;
  role: WorkspaceRole;
  enabledConnectorIds?: string[];
}

export async function signAccessJwt(input: AccessJwtClaims): Promise<string> {
  return new SignJWT({
    typ: "kova_access",
    sid: input.sessionId,
    ver: input.tokenVersion,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(JWT_ISSUER)
    .setAudience(WEB_AUDIENCE)
    .setSubject(input.userId)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(getJwtSecretKey());
}

export async function verifyAccessJwt(token: string): Promise<AccessJwtClaims | null> {
  const trimmed = token.trim();
  if (!trimmed || !trimmed.includes(".")) return null;
  try {
    const { payload } = await jwtVerify(trimmed, getJwtSecretKey(), {
      issuer: JWT_ISSUER,
      audience: WEB_AUDIENCE,
    });
    const rec = payload as JWTPayload & {
      typ?: unknown;
      sid?: unknown;
      ver?: unknown;
    };
    if (
      rec.typ !== "kova_access" ||
      typeof rec.sub !== "string" ||
      !rec.sub.trim() ||
      typeof rec.sid !== "string" ||
      !rec.sid.trim() ||
      typeof rec.ver !== "number"
    ) {
      return null;
    }
    return {
      userId: rec.sub,
      sessionId: rec.sid,
      tokenVersion: rec.ver,
    };
  } catch {
    return null;
  }
}

export async function signRunJwt(input: RunJwtClaims): Promise<string> {
  return new SignJWT({
    typ: "kova_run",
    ws: input.workspaceId,
    run: input.runId,
    scopeType: input.scopeType,
    scopeId: input.scopeId,
    ...(input.roomId ? { roomId: input.roomId } : {}),
    role: input.role,
    ...(input.enabledConnectorIds !== undefined ? { tools: input.enabledConnectorIds } : {}),
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(JWT_ISSUER)
    .setAudience(TOOLS_AUDIENCE)
    .setSubject(input.userId)
    .setIssuedAt()
    .setExpirationTime(`${RUN_TOKEN_TTL_SECONDS}s`)
    .sign(getJwtSecretKey());
}

export async function verifyRunJwt(token: string): Promise<RunJwtClaims | null> {
  const trimmed = token.trim();
  if (!trimmed || !trimmed.includes(".")) return null;
  try {
    const { payload } = await jwtVerify(trimmed, getJwtSecretKey(), {
      issuer: JWT_ISSUER,
      audience: TOOLS_AUDIENCE,
    });
    const rec = payload as JWTPayload & {
      typ?: unknown;
      ws?: unknown;
      run?: unknown;
      scopeType?: unknown;
      scopeId?: unknown;
      roomId?: unknown;
      role?: unknown;
      tools?: unknown;
    };
    if (
      rec.typ !== "kova_run" ||
      typeof rec.sub !== "string" ||
      !rec.sub.trim() ||
      typeof rec.ws !== "string" ||
      !rec.ws.trim() ||
      typeof rec.run !== "string" ||
      !rec.run.trim() ||
      typeof rec.scopeType !== "string" ||
      typeof rec.scopeId !== "string"
    ) {
      return null;
    }
    const role: WorkspaceRole = rec.role === "owner" || rec.role === "admin" ? rec.role : "member";
    const enabledConnectorIds = Array.isArray(rec.tools)
      ? rec.tools.filter((item): item is string => typeof item === "string")
      : undefined;
    const roomId =
      typeof rec.roomId === "string" && rec.roomId.trim() ? rec.roomId.trim() : undefined;
    return {
      userId: rec.sub,
      workspaceId: rec.ws,
      runId: rec.run,
      scopeType: rec.scopeType as ExecutionSurface,
      scopeId: rec.scopeId,
      roomId,
      role,
      enabledConnectorIds,
    };
  } catch {
    return null;
  }
}
