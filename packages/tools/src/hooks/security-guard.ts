import path from "node:path";
import { isTeamCaptainContext, isTeamWorkerContext } from "../context.js";
import type { PiExtensionAPI, PiToolCallEventResult } from "../pi-types.js";
import type { KovaToolContext } from "../types.js";

const MAX_TEAM_TASKS_PER_BATCH = 8;

function isProtectedPiAgentPath(rawPath: string, userVolumeDir: string): boolean {
  const normalized = rawPath.replace(/\\/g, "/");
  const lower = normalized.toLowerCase();
  if (lower.includes("/.pi-agent/") || lower.endsWith("/.pi-agent")) return true;
  if (lower.includes("/.pi/agent/auth.json") || lower.includes("/.pi/agent/models.json")) {
    return true;
  }
  const resolved = path.resolve(rawPath);
  const protectedRoot = path.resolve(userVolumeDir, ".pi-agent");
  return resolved === protectedRoot || resolved.startsWith(`${protectedRoot}${path.sep}`);
}

function extractTargetRoomIdFromPath(rawPath: string, workspaceVolumeDir: string): string | null {
  const normalized = rawPath.replace(/\\/g, "/");
  const directMatch = normalized.match(/\/workspace\/rooms\/([^/]+)/);
  if (directMatch?.[1]) return directMatch[1];

  const resolved = path.resolve(rawPath);
  const roomsRoot = path.resolve(workspaceVolumeDir, "rooms");
  if (resolved === roomsRoot) return "*";
  if (resolved.startsWith(`${roomsRoot}${path.sep}`)) {
    const rest = resolved.slice(roomsRoot.length + 1);
    const firstSegment = rest.split(path.sep)[0];
    return firstSegment || "*";
  }
  return null;
}

function isDisallowedRoomDirectoryPath(rawPath: string, ctx: KovaToolContext): boolean {
  const targetRoomId = extractTargetRoomIdFromPath(rawPath, ctx.workspaceVolumeDir);
  if (!targetRoomId) return false;
  const activeRoomId = ctx.scopeType === "room" ? ctx.scopeId?.trim() : "";
  return !activeRoomId || targetRoomId !== activeRoomId;
}

function commandTouchesDisallowedRoomDir(command: string, ctx: KovaToolContext): boolean {
  const matches = command.matchAll(/\/rooms\/([a-zA-Z0-9._-]+)/g);
  const activeRoomId = ctx.scopeType === "room" ? ctx.scopeId?.trim() : "";
  let foundSpecific = false;
  for (const m of matches) {
    foundSpecific = true;
    const targetRoomId = m[1];
    if (!activeRoomId || targetRoomId !== activeRoomId) {
      return true;
    }
  }
  if (!foundSpecific && /\/kova\/workspace\/rooms\b/.test(command)) {
    return true;
  }
  return false;
}

function extractPathFromToolInput(input: Record<string, unknown>): string | null {
  for (const key of ["path", "filePath", "file_path", "targetPath", "dir", "directory"]) {
    const val = input[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function commandTouchesProtectedSecrets(command: string): boolean {
  const lower = command.toLowerCase();
  if (
    lower.includes(".pi-agent") ||
    lower.includes(".pi/agent/auth.json") ||
    lower.includes(".pi/agent/models.json")
  ) {
    return true;
  }
  if (
    /\b(env|printenv)\b/.test(lower) &&
    (lower.includes("kova_runtime_token") || lower.includes("kova_run_jwt"))
  ) {
    return true;
  }
  if (
    /\$kova_runtime_token|\$\{kova_runtime_token\}|\$kova_run_jwt|\$\{kova_run_jwt\}/i.test(command)
  ) {
    return true;
  }
  return false;
}

function validateTeamTaskBatchInput(input: Record<string, unknown>): PiToolCallEventResult | null {
  const tasks = input.tasks;
  if (!Array.isArray(tasks) || tasks.length === 0) {
    return {
      block: true,
      reason: "参数校验失败：tasks 必须为非空数组（至少 1 项子任务）。",
    };
  }
  if (tasks.length > MAX_TEAM_TASKS_PER_BATCH) {
    return {
      block: true,
      reason: `参数校验失败：单次最多拆解 ${MAX_TEAM_TASKS_PER_BATCH} 个子任务（当前传入 ${tasks.length} 个），请合并后重新提交。`,
    };
  }

  for (let i = 0; i < tasks.length; i += 1) {
    const item = tasks[i];
    if (!item || typeof item !== "object") {
      return { block: true, reason: `参数校验失败：第 ${i + 1} 项子任务必须为对象。` };
    }
    const rec = item as Record<string, unknown>;
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    const brief = typeof rec.brief === "string" ? rec.brief.trim() : "";
    const handle = typeof rec.assigneeHandle === "string" ? rec.assigneeHandle.trim() : "";
    if (!title || !brief || !handle) {
      return {
        block: true,
        reason: `参数校验失败：第 ${i + 1} 项子任务缺少必填字段 title、brief 或 assigneeHandle。`,
      };
    }
    const key = typeof rec.key === "string" ? rec.key.trim().toLowerCase() : "";
    if (key && Array.isArray(rec.dependsOn)) {
      const selfDep = rec.dependsOn.some(
        (d) => typeof d === "string" && d.trim().toLowerCase() === key
      );
      if (selfDep) {
        return {
          block: true,
          reason: `参数校验失败：子任务「${title}」不能依赖自身 (${key})。`,
        };
      }
    }
  }
  return null;
}

/**
 * Pre-execution Security & Workflow Guard (`tool_call`):
 * 1. Protects tenant `.pi-agent` credentials & `KOVA_RUNTIME_TOKEN` across all built-in tools.
 * 2. Enforces Agent Team Captain & Worker flow boundaries inside Pi before execution.
 * 3. Pre-validates `kova_team_*` batch payloads locally before hitting Control Plane APIs.
 */
export function registerSecurityGuardHook(pi: PiExtensionAPI, getCtx: () => KovaToolContext): void {
  pi.on("tool_call", (event) => {
    const ctx = getCtx();
    const toolName = event.toolName;
    const input = event.input ?? {};
    const isCloudSandbox = process.env.KOVA_RUNTIME_KIND === "cloud-sandbox";

    // 1. Protect tenant `.pi-agent` model credentials inside Cloud Harness Sandboxes
    if (isCloudSandbox) {
      if (
        toolName === "read" ||
        toolName === "write" ||
        toolName === "edit" ||
        toolName === "grep" ||
        toolName === "find" ||
        toolName === "ls"
      ) {
        const targetPath = extractPathFromToolInput(input);
        if (targetPath && isProtectedPiAgentPath(targetPath, ctx.userVolumeDir)) {
          return {
            block: true,
            reason: "安全拦截：禁止读取或修改受保护的模型凭证目录 (.pi-agent)。",
          };
        }
        if (targetPath && isDisallowedRoomDirectoryPath(targetPath, ctx)) {
          return {
            block: true,
            reason: "安全拦截：当前执行上下文无权访问其他私密群聊目录 (/kova/workspace/rooms)。",
          };
        }
      }

      if (toolName === "bash" || toolName === "powershell") {
        const cmd = typeof input.command === "string" ? input.command : "";
        if (cmd && commandTouchesProtectedSecrets(cmd)) {
          return {
            block: true,
            reason: "安全拦截：禁止通过终端命令访问受保护的模型凭证或运行时 Token。",
          };
        }
        if (cmd && commandTouchesDisallowedRoomDir(cmd, ctx)) {
          return {
            block: true,
            reason:
              "安全拦截：禁止通过终端命令跨群读取或列出私密群聊目录 (/kova/workspace/rooms)。",
          };
        }
      }
    }

    // 2. Agent Team workflow boundaries
    if (isTeamCaptainContext(ctx)) {
      if (toolName === "kova_post_room_message") {
        return {
          block: true,
          reason:
            "流程拦截：Agent Team 协作期间无需主动向主群发消息，请将最终结论输出在当前协作空间，由用户确认后手动点击「分享到群」。",
        };
      }

      if (toolName === "kova_team_plan_and_dispatch" || toolName === "kova_team_add_tasks") {
        const validationError = validateTeamTaskBatchInput(input);
        if (validationError) return validationError;
      }
    }

    if (isTeamWorkerContext(ctx)) {
      if (toolName.startsWith("kova_team_")) {
        return {
          block: true,
          reason: "权限拦截：队员执行会话不可调用队长调度工具，请专注完成当前子任务。",
        };
      }
      if (toolName === "kova_post_room_message") {
        return {
          block: true,
          reason:
            "流程拦截：协作队员无需直接向主群发消息，请直接输出你的交付结论，系统会自动回传给 Kova 队长。",
        };
      }
    }

    // 3. Volume tool path traversal guard
    if (
      toolName === "kova_list_volume_files" ||
      toolName === "kova_read_volume_file" ||
      toolName === "kova_write_volume_file"
    ) {
      const rel = typeof input.path === "string" ? input.path : "";
      if (rel.includes("..")) {
        return {
          block: true,
          reason: "安全拦截：volume 文件路径禁止包含 `..` 越界片段。",
        };
      }
    }

    return undefined;
  });
}
