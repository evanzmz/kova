import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { callControlPlaneJson } from "../client.js";
import { resolveActiveRoomId } from "../context.js";
import type { KovaToolContext, KovaToolDefinition } from "../types.js";

type VolumeScope = "personal" | "workspace" | "uploads" | "artifacts" | "room";

function parseScope(raw: unknown): VolumeScope {
  if (raw === "personal" || raw === "uploads" || raw === "artifacts" || raw === "room") {
    return raw;
  }
  return "workspace";
}

function getScopeVolumeRoot(ctx: KovaToolContext, scope: VolumeScope): string {
  if (scope === "personal") return path.join(ctx.userVolumeDir, "files");
  if (scope === "uploads") return path.join(ctx.workspaceVolumeDir, "uploads");
  if (scope === "artifacts") return path.join(ctx.workspaceVolumeDir, "artifacts");
  if (scope === "room") {
    const roomId = resolveActiveRoomId(ctx);
    if (!roomId) {
      throw new Error("当前执行上下文不属于具体群聊，请改用 workspace 或 personal 目录");
    }
    return path.join(ctx.workspaceVolumeDir, "rooms", roomId);
  }
  return path.join(ctx.workspaceVolumeDir, "files");
}

function hasLocalVolumeMount(ctx: KovaToolContext, scope: VolumeScope): boolean {
  const baseMount = scope === "personal" ? ctx.userVolumeDir : ctx.workspaceVolumeDir;
  return existsSync(baseMount);
}

function resolveSafeVolumePath(ctx: KovaToolContext, scope: VolumeScope, relPath = ""): string {
  const root = getScopeVolumeRoot(ctx, scope);
  const resolvedRoot = path.resolve(root);
  const cleaned = relPath.trim().replace(/^\/+/, "");
  const resolved = cleaned ? path.resolve(resolvedRoot, cleaned) : resolvedRoot;

  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("非法路径：禁止访问挂载目录以外的路径");
  }
  return resolved;
}

export const BUILTIN_VOLUME_TOOLS: readonly KovaToolDefinition[] = [
  {
    name: "kova_list_volume_files",
    description:
      "列出当前租户隔离存储中的文件（personal=个人文件，workspace=工作区共享文件，room=当前群聊共享目录，uploads=用户上传附件，artifacts=Agent 交付产物）",
    category: "builtin",
    connectorId: "workspace-files",
    inputSchema: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["personal", "workspace", "room", "uploads", "artifacts"],
          description: "目标目录范围",
        },
        path: {
          type: "string",
          description: "相对子目录路径（可选）",
        },
      },
      required: ["scope"],
    },
    async execute(args, ctx) {
      const scope = parseScope(args.scope);
      const rel = typeof args.path === "string" ? args.path.trim() : "";

      if (scope === "room" && !resolveActiveRoomId(ctx)) {
        return {
          isError: true,
          content: [{ type: "text", text: "当前会话不属于具体群聊，无法访问 room 目录" }],
        };
      }

      // In local laptop bridge mode without `/kova/*` volume mounts, fall back to control-plane API
      if (!hasLocalVolumeMount(ctx, scope) && ctx.serverUrl && (ctx.runToken || ctx.runtimeToken)) {
        const qs = new URLSearchParams({ scope, action: "list" });
        if (rel) qs.set("path", rel);
        const data = await callControlPlaneJson<{
          entries?: Array<{ name: string; kind: string; size?: number }>;
        }>(ctx, `/api/internal/tools/files?${qs.toString()}`);
        const entries = data.entries ?? [];
        const lines = entries.map(
          (e) => `${e.kind === "directory" ? "[DIR] " : "[FILE]"} ${e.name}`
        );
        return {
          content: [{ type: "text", text: lines.length > 0 ? lines.join("\n") : "目录为空。" }],
        };
      }

      const absDir = resolveSafeVolumePath(ctx, scope, rel);
      if (!existsSync(absDir)) {
        return { content: [{ type: "text", text: "目录为空（尚未创建文件）。" }] };
      }
      const entries = await readdir(absDir, { withFileTypes: true });
      const lines = entries
        .filter((e) => !e.name.startsWith(".DS_Store"))
        .map((e) => `${e.isDirectory() ? "[DIR] " : "[FILE]"} ${e.name}`);
      return {
        content: [
          {
            type: "text",
            text: lines.length > 0 ? lines.join("\n") : "目录为空。",
          },
        ],
      };
    },
  },
  {
    name: "kova_read_volume_file",
    description: "读取租户隔离存储中的文本文件、群聊共享文件、上传附件或交付产物",
    category: "builtin",
    connectorId: "workspace-files",
    inputSchema: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["personal", "workspace", "room", "uploads", "artifacts"],
          description: "目标目录范围",
        },
        path: {
          type: "string",
          description: "文件相对路径",
        },
      },
      required: ["scope", "path"],
    },
    async execute(args, ctx) {
      const scope = parseScope(args.scope);
      const rel = typeof args.path === "string" ? args.path.trim() : "";
      if (!rel) {
        return { isError: true, content: [{ type: "text", text: "缺少 path 参数" }] };
      }
      if (scope === "room" && !resolveActiveRoomId(ctx)) {
        return {
          isError: true,
          content: [{ type: "text", text: "当前会话不属于具体群聊，无法访问 room 目录" }],
        };
      }

      if (!hasLocalVolumeMount(ctx, scope) && ctx.serverUrl && (ctx.runToken || ctx.runtimeToken)) {
        const qs = new URLSearchParams({ scope, action: "read", path: rel });
        const data = await callControlPlaneJson<{ content: string }>(
          ctx,
          `/api/internal/tools/files?${qs.toString()}`
        );
        return { content: [{ type: "text", text: data.content }] };
      }

      const absPath = resolveSafeVolumePath(ctx, scope, rel);
      const content = await readFile(absPath, "utf8");
      return { content: [{ type: "text", text: content }] };
    },
  },
  {
    name: "kova_write_volume_file",
    description:
      "将文本内容写入租户隔离存储目录（personal=个人私有文件，workspace=工作区共享文件，room=当前群聊共享目录，artifacts=Agent 交付产物）",
    category: "builtin",
    connectorId: "workspace-files",
    inputSchema: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["personal", "workspace", "room", "artifacts"],
          description: "目标写入范围",
        },
        path: {
          type: "string",
          description: "文件相对路径（如 reports/summary.md）",
        },
        content: {
          type: "string",
          description: "要写入的文本内容",
        },
      },
      required: ["scope", "path", "content"],
    },
    async execute(args, ctx) {
      const scope = parseScope(args.scope);
      if (scope === "uploads") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "uploads 目录仅用于用户上传，请写入 room、workspace 或 artifacts",
            },
          ],
        };
      }
      const rel = typeof args.path === "string" ? args.path.trim() : "";
      const content = typeof args.content === "string" ? args.content : "";
      if (!rel) {
        return { isError: true, content: [{ type: "text", text: "缺少 path 参数" }] };
      }
      if (scope === "room" && !resolveActiveRoomId(ctx)) {
        return {
          isError: true,
          content: [{ type: "text", text: "当前会话不属于具体群聊，无法写入 room 目录" }],
        };
      }

      if (!hasLocalVolumeMount(ctx, scope) && ctx.serverUrl && (ctx.runToken || ctx.runtimeToken)) {
        const saved = await callControlPlaneJson<{ storageKey: string; bytes: number }>(
          ctx,
          "/api/internal/tools/files",
          {
            method: "POST",
            body: { scope, path: rel, content },
          }
        );
        return {
          content: [
            {
              type: "text",
              text: `已写入 ${scope}/${rel}（${saved.bytes} bytes）`,
            },
          ],
        };
      }

      const absPath = resolveSafeVolumePath(ctx, scope, rel);
      await mkdir(path.dirname(absPath), { recursive: true });
      await writeFile(absPath, content, "utf8");
      return {
        content: [
          {
            type: "text",
            text: `已写入 ${absPath}（${Buffer.byteLength(content, "utf8")} bytes）`,
          },
        ],
      };
    },
  },
];
