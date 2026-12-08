import type { ChildProcessWithoutNullStreams } from "node:child_process";

export function killProcessTree(child: ChildProcessWithoutNullStreams): void {
  if (child.killed || child.exitCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    // Ignore
  }
  const timer = setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore
      }
    }
  }, 3000);
  timer.unref();
}

export function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (typeof block === "string") return block;
      if (block && typeof block === "object" && (block as { type?: string }).type === "text") {
        const text = (block as { text?: unknown }).text;
        return typeof text === "string" ? text : "";
      }
      return "";
    })
    .join("");
}

export function extractThinkingFromContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (block && typeof block === "object" && (block as { type?: string }).type === "thinking") {
        const thinking = (block as { thinking?: unknown }).thinking;
        return typeof thinking === "string" ? thinking : "";
      }
      return "";
    })
    .filter(Boolean)
    .join("\n\n");
}

export function extractFilePath(obj: unknown): string | null {
  if (!obj || typeof obj !== "object") return null;
  const rec = obj as Record<string, unknown>;
  const candidate = rec.path ?? rec.file_path ?? rec.filePath ?? rec.targetFile;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : null;
}
