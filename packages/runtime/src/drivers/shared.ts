import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { resolveCliInvocation } from "./cli-invocation.js";

export const TOOL_INPUT_PREVIEW_MAX_BYTES = 4096;
export const TOOL_OUTPUT_PREVIEW_MAX_BYTES = 8192;

const isolatedProcesses = new WeakMap<ChildProcessWithoutNullStreams, boolean>();

export function spawnIsolatedCli(binary: string, args: readonly string[], cwd: string) {
  const launch = resolveCliInvocation(binary, args);
  const child = spawn(launch.command, launch.args, {
    cwd,
    detached: process.platform !== "win32",
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  isolatedProcesses.set(child, false);
  return child;
}

export function killProcessTree(child: ChildProcessWithoutNullStreams): void {
  const terminating = isolatedProcesses.get(child);
  if (terminating) return;
  if (terminating === false && child.pid) {
    isolatedProcesses.set(child, true);
    if (process.platform !== "win32") {
      try {
        process.kill(-child.pid, "SIGKILL");
        return;
      } catch {
        // The group may have exited before cleanup.
      }
    } else if (child.exitCode === null && child.signalCode === null && !child.killed) {
      const taskkill = path.join(
        process.env.SystemRoot || "C:\\Windows",
        "System32",
        "taskkill.exe"
      );
      execFile(
        taskkill,
        ["/PID", String(child.pid), "/T", "/F"],
        { windowsHide: true, timeout: 3000 },
        (error) => {
          if (error && child.exitCode === null && child.signalCode === null) child.kill();
        }
      );
      return;
    }
  }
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

/**
 * Truncates a string to fit within `maxBytes` UTF-8 bytes without splitting
 * multi-byte characters or surrogate pairs (mirrors Multica's `toolOutputPreview`).
 */
export function truncateUtf8Preview(
  raw: string,
  maxBytes: number
): { text: string; truncated: boolean } {
  if (!raw) return { text: "", truncated: false };
  if (Buffer.byteLength(raw, "utf8") <= maxBytes) {
    return { text: raw, truncated: false };
  }
  const buf = Buffer.from(raw, "utf8");
  let end = maxBytes;
  // Walk back past UTF-8 continuation bytes (10xxxxxx)
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return {
    text: buf.subarray(0, end).toString("utf8"),
    truncated: true,
  };
}

export function formatToolInputPreview(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  let formatted = "";
  if (typeof raw === "string") {
    formatted = raw.trim();
  } else if (typeof raw === "object") {
    if (!Array.isArray(raw) && Object.keys(raw as Record<string, unknown>).length === 0) {
      return undefined;
    }
    try {
      formatted = JSON.stringify(raw, null, 2);
    } catch {
      formatted = String(raw);
    }
  } else {
    formatted = String(raw);
  }
  if (!formatted) return undefined;
  const { text, truncated } = truncateUtf8Preview(formatted, TOOL_INPUT_PREVIEW_MAX_BYTES);
  return truncated ? `${text}\n…(输入已截断)` : text;
}

function extractReadableToolResult(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const text = extractTextFromContent(raw);
    if (text.trim()) return text;
    try {
      return JSON.stringify(raw, null, 2);
    } catch {
      return String(raw);
    }
  }
  if (typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    // Pi / MCP tool result shape: { content: [{ type: "text", text: "..." }], details?: ... }
    if (Array.isArray(rec.content)) {
      const text = extractTextFromContent(rec.content);
      if (text.trim()) return text;
    }
    if (typeof rec.output === "string" && rec.output.trim()) return rec.output;
    if (typeof rec.text === "string" && rec.text.trim()) return rec.text;
    try {
      return JSON.stringify(raw, null, 2);
    } catch {
      return String(raw);
    }
  }
  return String(raw);
}

export function formatToolOutputPreview(raw: unknown): {
  output?: string;
  outputTruncated?: boolean;
} {
  const readable = extractReadableToolResult(raw).trim();
  if (!readable) return {};
  const { text, truncated } = truncateUtf8Preview(readable, TOOL_OUTPUT_PREVIEW_MAX_BYTES);
  return {
    output: text,
    ...(truncated ? { outputTruncated: true } : {}),
  };
}
