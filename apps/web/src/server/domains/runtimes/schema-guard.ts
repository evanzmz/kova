/**
 * Turns "column does not exist" failures into an actionable upgrade message.
 *
 * The local-CLI capability columns (`agent_runtimes.models` / `session_reasoning`) are applied
 * through `db:push` -- this repo has no migration folder. Deploying the web app before pushing
 * the schema otherwise surfaces as an opaque 42703 error on every claim/register request.
 */
function collectPgErrorChain(error: unknown): { codes: string[]; message: string } {
  const codes: string[] = [];
  const messages: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    const record = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof record.code === "string") codes.push(record.code);
    if (typeof record.message === "string") messages.push(record.message);
    current = record.cause;
  }
  return { codes, message: messages.join(" | ") };
}

export function rethrowRuntimeSchemaMismatch(error: unknown): never {
  const { codes, message } = collectPgErrorChain(error);
  if (codes.includes("42703") && /agent_runtimes\.(models|session_reasoning)/i.test(message)) {
    throw new Error(
      "数据库结构过旧：缺少 agent_runtimes.models / session_reasoning 列。请先运行 `pnpm run db:push` 再升级 Web 与本地桥接。",
      { cause: error }
    );
  }
  throw error;
}
