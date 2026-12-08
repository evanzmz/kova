import { eq } from "drizzle-orm";
import { db } from "@/db";
import { sandboxInstances } from "@/db/schema";
import { authenticateRuntimeToken } from "@/server/domains/runtimes";

export async function authenticateDaemonRequest(
  request: Request
): Promise<{ tokenId: string; workspaceId: string; userId?: string } | null> {
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;
  const auth = await authenticateRuntimeToken(token);
  if (!auth) return null;

  const [sandbox] = await db
    .select({ userId: sandboxInstances.userId })
    .from(sandboxInstances)
    .where(eq(sandboxInstances.tokenId, auth.tokenId))
    .limit(1);

  return {
    tokenId: auth.tokenId,
    workspaceId: auth.workspaceId,
    userId: sandbox?.userId,
  };
}
