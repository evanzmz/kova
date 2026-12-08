import type { KovaToolContext } from "./types.js";

/**
 * Lightweight authenticated HTTP client for tools that need to call back into
 * the Kova Control Plane (`/api/internal/tools/*` or `/api/context/*`).
 * Sandboxes never hold direct PostgreSQL credentials.
 */
export async function callControlPlaneJson<T = unknown>(
  ctx: KovaToolContext,
  endpointPath: string,
  init?: { method?: "GET" | "POST" | "PATCH"; body?: unknown }
): Promise<T> {
  const authToken = ctx.runToken || ctx.runtimeToken;
  if (!ctx.serverUrl || !authToken) {
    throw new Error(
      "缺少 KOVA_SERVER_URL 或 KOVA_RUN_JWT / KOVA_RUNTIME_TOKEN，无法调用控制面工具接口"
    );
  }
  const base = ctx.serverUrl.replace(/\/+$/, "");
  const pathPart = endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`;
  const res = await fetch(`${base}${pathPart}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${authToken}`,
      "Content-Type": "application/json",
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`控制面请求失败 (${res.status}): ${text.slice(0, 240)}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}
