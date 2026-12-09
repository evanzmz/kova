import { existsSync, mkdirSync, statSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  DaemonDirectoryBrowseResponse,
  DaemonDirectoryEntry,
  DaemonDirectoryRoot,
  RuntimeDaemonKind,
} from "@kova/protocol";

const KOVA_MANAGED_WORKSPACES_REL = [".kova", "workspaces"] as const;
const COMMON_PROJECT_DIRS = ["Projects", "Code", "Developer", "Workspace", "Documents"] as const;
const MAX_DISCOVERED_GIT_ROOTS = 12;
const MAX_DIR_ENTRIES = 200;

export function expandHomeDir(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function resolveManagedWorkspacesRoot(): string {
  return path.join(os.homedir(), ...KOVA_MANAGED_WORKSPACES_REL);
}

function isPathInsideBase(candidate: string, baseDir: string): boolean {
  const resolvedCandidate = path.resolve(candidate);
  const resolvedBase = path.resolve(baseDir);
  return (
    resolvedCandidate === resolvedBase || resolvedCandidate.startsWith(`${resolvedBase}${path.sep}`)
  );
}

/**
 * Resolves the concrete working directory for a single `ClaimedRun`:
 * - Expands `~/` against the host user's `$HOME`.
 * - Auto-creates tenant volume subdirectories inside cloud sandboxes (`/kova/workspace/*`, `/kova/user/*`, `/work`)
 *   and managed local fallback directories under `~/.kova/workspaces/*`.
 * - Validates user-selected explicit host directories exist and are directories before launching CLIs.
 */
export function resolveExecutionCwd(
  runCwd: string | undefined,
  fallbackCwd: string,
  kind: RuntimeDaemonKind
): { ok: true; cwd: string } | { ok: false; error: string } {
  const rawTarget = runCwd?.trim();
  const targetCwd = rawTarget ? path.resolve(expandHomeDir(rawTarget)) : path.resolve(fallbackCwd);

  if (kind === "cloud-sandbox") {
    const allowedAutoCreate =
      targetCwd === "/work" ||
      isPathInsideBase(targetCwd, "/kova/workspace") ||
      isPathInsideBase(targetCwd, "/kova/user");
    if (allowedAutoCreate) {
      mkdirSync(targetCwd, { recursive: true });
      if (/^\/kova\/workspace\/rooms\/[^/]+$/.test(targetCwd)) {
        mkdirSync(path.join(targetCwd, "uploads"), { recursive: true });
        mkdirSync(path.join(targetCwd, "artifacts"), { recursive: true });
      }
    }
  } else {
    const managedRoot = resolveManagedWorkspacesRoot();
    if (isPathInsideBase(targetCwd, managedRoot)) {
      mkdirSync(targetCwd, { recursive: true });
    }
  }

  if (!existsSync(targetCwd)) {
    return {
      ok: false,
      error: `工作目录不存在（${targetCwd}），请检查目录是否存在或在界面重新选择工作目录。`,
    };
  }

  try {
    if (!statSync(targetCwd).isDirectory()) {
      return {
        ok: false,
        error: `工作目录路径不是文件夹（${targetCwd}），请重新选择目录。`,
      };
    }
  } catch (err) {
    return {
      ok: false,
      error: `无法访问工作目录（${targetCwd}）：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return { ok: true, cwd: targetCwd };
}

function isSafeSingleFolderName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return false;
  if (trimmed.includes("/") || trimmed.includes("\\")) return false;
  return trimmed.length <= 128;
}

async function collectQuickRoots(startupCwd: string): Promise<DaemonDirectoryRoot[]> {
  const homeDir = os.homedir();
  const managedRoot = resolveManagedWorkspacesRoot();
  mkdirSync(managedRoot, { recursive: true });

  const roots: DaemonDirectoryRoot[] = [];
  const seenPaths = new Set<string>();
  const pushRoot = (root: DaemonDirectoryRoot): void => {
    const resolved = path.resolve(root.path);
    if (seenPaths.has(resolved) || !existsSync(resolved)) return;
    try {
      if (!statSync(resolved).isDirectory()) return;
    } catch {
      return;
    }
    seenPaths.add(resolved);
    roots.push({
      ...root,
      path: resolved,
      isGitRepo: root.isGitRepo ?? existsSync(path.join(resolved, ".git")),
    });
  };

  if (startupCwd && existsSync(startupCwd)) {
    pushRoot({
      label: `启动目录 (${path.basename(startupCwd) || startupCwd})`,
      path: startupCwd,
      kind: "startup",
    });
  }

  pushRoot({ label: "主目录 (~)", path: homeDir, kind: "home" });
  pushRoot({ label: "Kova 自动目录", path: managedRoot, kind: "managed" });

  const gitCandidates: DaemonDirectoryRoot[] = [];
  for (const name of COMMON_PROJECT_DIRS) {
    const candidate = path.join(homeDir, name);
    if (!existsSync(candidate)) continue;
    pushRoot({ label: name, path: candidate, kind: "workspace" });

    if (gitCandidates.length >= MAX_DISCOVERED_GIT_ROOTS) continue;
    try {
      const children = await readdir(candidate, { withFileTypes: true });
      for (const child of children) {
        if (!child.isDirectory() || child.name.startsWith(".")) continue;
        const childPath = path.join(candidate, child.name);
        if (existsSync(path.join(childPath, ".git"))) {
          gitCandidates.push({
            label: child.name,
            path: childPath,
            kind: "git",
            isGitRepo: true,
          });
          if (gitCandidates.length >= MAX_DISCOVERED_GIT_ROOTS) break;
        }
      }
    } catch {
      // Skip unreadable project container
    }
  }

  for (const repo of gitCandidates) {
    pushRoot(repo);
  }

  return roots;
}

/**
 * Safely browses directories on the local runtime host for the web folder picker UI.
 */
export async function browseLocalDirectories(params: {
  targetPath?: string;
  action?: "list" | "mkdir";
  folderName?: string;
  startupCwd: string;
}): Promise<DaemonDirectoryBrowseResponse> {
  const homeDir = os.homedir();
  const managedRoot = resolveManagedWorkspacesRoot();
  const roots = await collectQuickRoots(params.startupCwd);

  const rawRequested = params.targetPath?.trim();
  let currentPath = rawRequested
    ? path.resolve(expandHomeDir(rawRequested))
    : existsSync(params.startupCwd)
      ? path.resolve(params.startupCwd)
      : path.resolve(homeDir);

  if (params.action === "mkdir") {
    const folderName = params.folderName?.trim() ?? "";
    if (!isSafeSingleFolderName(folderName)) {
      return {
        currentPath,
        parentPath: path.dirname(currentPath) === currentPath ? null : path.dirname(currentPath),
        homeDir,
        startupCwd: params.startupCwd,
        defaultManagedRoot: managedRoot,
        roots,
        entries: [],
        error: "文件夹名称无效，不能包含路径分隔符或 ..",
      };
    }
    const nextDir = path.join(currentPath, folderName);
    await mkdir(nextDir, { recursive: true });
    currentPath = nextDir;
  }

  if (!existsSync(currentPath)) {
    return {
      currentPath,
      parentPath: path.dirname(currentPath) === currentPath ? null : path.dirname(currentPath),
      homeDir,
      startupCwd: params.startupCwd,
      defaultManagedRoot: managedRoot,
      roots,
      entries: [],
      error: `目录不存在：${currentPath}`,
    };
  }

  try {
    if (!statSync(currentPath).isDirectory()) {
      return {
        currentPath,
        parentPath: path.dirname(currentPath) === currentPath ? null : path.dirname(currentPath),
        homeDir,
        startupCwd: params.startupCwd,
        defaultManagedRoot: managedRoot,
        roots,
        entries: [],
        error: `指定路径不是目录：${currentPath}`,
      };
    }

    const dirEntries = await readdir(currentPath, { withFileTypes: true });
    const allowDotDirs =
      isPathInsideBase(currentPath, path.join(homeDir, ".kova")) ||
      path.basename(currentPath).startsWith(".");

    const entries: DaemonDirectoryEntry[] = [];
    for (const item of dirEntries) {
      if (!item.isDirectory()) continue;
      if (!allowDotDirs && item.name.startsWith(".") && item.name !== ".kova") continue;
      const fullPath = path.join(currentPath, item.name);
      entries.push({
        name: item.name,
        path: fullPath,
        isGitRepo: existsSync(path.join(fullPath, ".git")),
      });
    }

    entries.sort((a, b) => {
      if (Boolean(a.isGitRepo) !== Boolean(b.isGitRepo)) {
        return a.isGitRepo ? -1 : 1;
      }
      return a.name.localeCompare(b.name, "zh-CN");
    });

    const parent = path.dirname(currentPath);
    return {
      currentPath,
      parentPath: parent === currentPath ? null : parent,
      homeDir,
      startupCwd: params.startupCwd,
      defaultManagedRoot: managedRoot,
      roots,
      entries: entries.slice(0, MAX_DIR_ENTRIES),
    };
  } catch (err) {
    const parent = path.dirname(currentPath);
    return {
      currentPath,
      parentPath: parent === currentPath ? null : parent,
      homeDir,
      startupCwd: params.startupCwd,
      defaultManagedRoot: managedRoot,
      roots,
      entries: [],
      error: `无法读取目录（${currentPath}）：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
