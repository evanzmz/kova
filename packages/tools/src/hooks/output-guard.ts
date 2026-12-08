import type { PiContentBlock, PiExtensionAPI } from "../pi-types.js";
import type { KovaToolContext } from "../types.js";

const MAX_TEXT_RESULT_CHARS = 48_000;

function sanitizeText(raw: string, secrets: string[]): { text: string; changed: boolean } {
  let out = raw;
  let changed = false;

  for (const secret of secrets) {
    if (secret.length >= 8 && out.includes(secret)) {
      out = out.split(secret).join("[REDACTED_KOVA_TOKEN]");
      changed = true;
    }
  }

  if (out.length > MAX_TEXT_RESULT_CHARS) {
    const head = out.slice(0, MAX_TEXT_RESULT_CHARS - 200);
    out = `${head}\n\n…（输出超过 ${MAX_TEXT_RESULT_CHARS} 字符已自动截断，请缩小查询范围或写入文件后分段读取）`;
    changed = true;
  }

  return { text: out, changed };
}

/**
 * Post-execution Output Guard (`tool_result`):
 * - Redacts `KOVA_RUNTIME_TOKEN` if any command/tool accidentally echoed it.
 * - Caps excessively large tool outputs to protect context window budget.
 */
export function registerOutputGuardHook(pi: PiExtensionAPI, getCtx: () => KovaToolContext): void {
  pi.on("tool_result", (event) => {
    const ctx = getCtx();
    const secrets = [
      ctx.runToken,
      process.env.KOVA_RUN_JWT,
      ctx.runtimeToken,
      process.env.KOVA_RUNTIME_TOKEN,
    ].filter((s): s is string => typeof s === "string" && s.trim().length >= 8);

    let modified = false;
    const nextContent: PiContentBlock[] = event.content.map((block) => {
      if (block.type !== "text") return block;
      const res = sanitizeText(block.text, secrets);
      if (!res.changed) return block;
      modified = true;
      return { type: "text", text: res.text };
    });

    if (!modified) return undefined;
    return { content: nextContent };
  });
}
