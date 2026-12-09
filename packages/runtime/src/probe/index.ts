import { execFile, spawn } from "node:child_process";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { LOCAL_CLI_CATALOG, type LocalCliSpec } from "@kova/protocol";
import { isNodeCliScript, resolveCliInvocation } from "../drivers/cli-invocation.js";
import type { LocalCliProvider, ProbedCli } from "../types.js";

const execFileAsync = promisify(execFile);

/**
 * Login-shell PATH resolution cache TTL (mirrors Multica's `shellResolveTTL = 30m`).
 * Keeps periodic discovery rounds pure-stat/PATH sweeps while still picking up
 * newly installed CLIs in login-shell-only dirs (nvm/fnm/volta/npm-global/~/.local/bin)
 * without restarting the daemon.
 */
const SHELL_RESOLVE_TTL_MS = 30 * 60 * 1000;
const LOGIN_SHELL_TIMEOUT_MS = 3_000;
const VERSION_PROBE_TIMEOUT_MS = 5_000;
const VERSION_PROBE_CONCURRENCY = 6;
const SUPPORTED_LOGIN_SHELLS = new Set(["bash", "zsh", "sh", "dash", "ksh"]);

export interface SkippedCli {
  provider: LocalCliProvider;
  displayName: string;
  command: string;
  binaryPath: string;
  version?: string;
  minVersion?: string;
  reason: string;
}

export interface ProbeLocalClisResult {
  clis: ProbedCli[];
  skipped: SkippedCli[];
}

interface ShellResolveCache {
  key: string;
  resolvedAt: number;
  entries: Map<string, string>;
}

let shellResolveCache: ShellResolveCache | null = null;

export function clearShellResolveCache(): void {
  shellResolveCache = null;
}

function shellResolveEnvKey(): string {
  return [process.env.PATH ?? "", process.env.SHELL ?? "", process.env.HOME ?? ""].join("\0");
}

function isSafeAgentName(name: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(name);
}

function isExecutableFile(filePath: string): boolean {
  try {
    const st = statSync(filePath);
    if (!st.isFile()) return false;
    if (process.platform === "win32") {
      const ext = path.extname(filePath).toLowerCase();
      const pathext = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      return pathext.includes(ext);
    }
    return (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function isExistingDir(dirPath: string): boolean {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function canonicalDir(dirPath: string): string {
  try {
    return realpathSync(dirPath);
  } catch {
    return path.resolve(dirPath);
  }
}

function isKovaHooksDir(dirPath: string): boolean {
  const home = os.homedir();
  if (!home) return false;
  return canonicalDir(dirPath) === canonicalDir(path.join(home, ".kova", "hooks"));
}

function canonicalizeDiscoveredPath(filePath: string): string {
  const abs = path.resolve(filePath);
  const dir = canonicalDir(path.dirname(abs));
  return path.join(dir, path.basename(abs));
}

function candidateNamesForPlatform(cmd: string): string[] {
  if (process.platform !== "win32") return [cmd];
  if (path.extname(cmd)) return [cmd];
  const pathext = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  return [cmd, ...pathext.map((ext) => `${cmd}${ext.toLowerCase()}`)];
}

/**
 * Direct PATH lookup (Tier 1/2), mirroring Multica's `resolveAgentExecutablePath`:
 * - Explicit path overrides (containing `/` or `\`) resolve directly and hard-miss if absent.
 * - Bare command names search process.env.PATH plus standard user/Homebrew bin dirs,
 *   skipping `~/.kova/hooks` wrapper directories.
 */
function resolveExecutableOnPath(cmd: string): string | null {
  if (cmd.includes("/") || cmd.includes("\\")) {
    const resolved = path.resolve(cmd);
    if (isExecutableFile(resolved)) return canonicalizeDiscoveredPath(resolved);
    try {
      if (
        process.platform === "win32" &&
        statSync(resolved).isFile() &&
        isNodeCliScript(resolved)
      ) {
        return canonicalizeDiscoveredPath(resolved);
      }
    } catch {
      // The explicit override was not found.
    }
    return null;
  }

  const pathEnv = process.env.PATH ?? "";
  const envDirs = pathEnv.split(path.delimiter).filter(Boolean);
  const home = os.homedir();
  const extraDirs =
    process.platform === "win32"
      ? []
      : [
          path.join(home, ".local", "bin"),
          path.join(home, ".antigravity", "bin"),
          "/opt/homebrew/bin",
          "/usr/local/bin",
          path.join(home, ".npm-global", "bin"),
        ];

  const seen = new Set<string>();
  const names = candidateNamesForPlatform(cmd);

  for (const dir of [...envDirs, ...extraDirs]) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    if (isKovaHooksDir(dir)) continue;

    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isExecutableFile(candidate)) {
        return canonicalizeDiscoveredPath(candidate);
      }
    }
  }
  return null;
}

/**
 * Builds the POSIX shell script run via `$SHELL -ilc`, ported directly from
 * Multica's `buildLoginShellResolveScript`:
 * - Clears aliases/shell functions (`unalias`, `unset -f`) so `command -v` reaches real binaries
 * - Resolves symlinks (`cd "$d" && pwd -P`) while the shell is alive (fnm/nvm multishells vanish on exit)
 * - Skips `~/.kova/hooks`
 * - Outputs `<name>\t<canonical_path>` in a single shell fork for all known CLIs.
 */
function buildLoginShellResolveScript(names: string[]): string {
  const lines: string[] = [
    `for n in ${names.join(" ")}; do`,
    `  unalias "$n" 2>/dev/null`,
    `  unset -f "$n" 2>/dev/null`,
    `  p=$(command -v "$n" 2>/dev/null) || continue`,
    `  [ -n "$p" ] || continue`,
    `  case "$p" in /*) ;; *) continue ;; esac`,
    `  d=$(dirname "$p") && f=$(basename "$p") && c=$(cd "$d" 2>/dev/null && pwd -P) || continue`,
    `  hc=""`,
    `  if [ -n "\${HOME:-}" ]; then hd="$HOME/.kova/hooks"; hc=$(cd "$hd" 2>/dev/null && pwd -P) || hc=""; fi`,
    `  if [ -n "$hc" ] && [ "$c" = "$hc" ]; then`,
    `    oldIFS=$IFS; IFS=:`,
    `    for d2 in $PATH; do`,
    `      [ -n "$d2" ] || d2=.`,
    `      c2=$(cd "$d2" 2>/dev/null && pwd -P) || continue`,
    `      [ "$c2" = "$hc" ] && continue`,
    `      if [ -f "$c2/$n" ] && [ -x "$c2/$n" ]; then c="$c2"; f="$n"; break; fi`,
    `    done`,
    `    IFS=$oldIFS`,
    `  fi`,
    `  printf '%s\\t%s\\n' "$n" "$c/$f"`,
    `done`,
  ];
  return lines.join("\n");
}

async function resolveAgentsViaLoginShell(names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (process.platform === "win32" || names.length === 0) return out;

  const shell = (process.env.SHELL ?? "").trim();
  if (!shell || !SUPPORTED_LOGIN_SHELLS.has(path.basename(shell))) {
    return out;
  }

  const safeNames = Array.from(new Set(names.filter(isSafeAgentName)));
  if (safeNames.length === 0) return out;

  const script = buildLoginShellResolveScript(safeNames);

  const rawStdout = await new Promise<string>((resolve) => {
    let stdout = "";
    let settled = false;
    const finish = (value: string): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const child = spawn(shell, ["-ilc", script], {
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
    });

    const killGroup = (): void => {
      try {
        if (child.pid) {
          process.kill(-child.pid, "SIGKILL");
        }
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    };

    const timer = setTimeout(() => {
      killGroup();
      // Hard backstop so surviving rc-file background helpers never hang stdout EOF
      setTimeout(() => finish(stdout), 500);
    }, LOGIN_SHELL_TIMEOUT_MS);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });

    child.on("error", () => {
      clearTimeout(timer);
      finish("");
    });

    child.on("close", () => {
      clearTimeout(timer);
      finish(stdout);
    });
  });

  for (const line of rawStdout.split("\n")) {
    const tabIdx = line.indexOf("\t");
    if (tabIdx <= 0) continue;
    const name = line.slice(0, tabIdx).trim();
    const resolved = line.slice(tabIdx + 1).trim();
    if (!name || !path.isAbsolute(resolved)) continue;
    if (!isExecutableFile(resolved)) continue;
    out.set(name, resolved);
  }

  return out;
}

async function cachedShellResolvedAgents(forceRefresh = false): Promise<Map<string, string>> {
  const key = shellResolveEnvKey();
  if (
    !forceRefresh &&
    shellResolveCache &&
    shellResolveCache.key === key &&
    Date.now() - shellResolveCache.resolvedAt < SHELL_RESOLVE_TTL_MS
  ) {
    return shellResolveCache.entries;
  }

  const allCommands = LOCAL_CLI_CATALOG.flatMap((spec) => listCommandNames(spec));
  const entries = await resolveAgentsViaLoginShell(allCommands);
  shellResolveCache = {
    key,
    resolvedAt: Date.now(),
    entries,
  };
  return entries;
}

function listCommandNames(spec: LocalCliSpec): string[] {
  return [spec.command, ...(spec.commandAliases ?? [])];
}

// ---------------------------------------------------------------------------
// Platform Desktop App Bundle & Native Installer Fallbacks (exact Multica paths)
// ---------------------------------------------------------------------------

function resolveWindowsNpmShim(shimPath: string, provider: "claude" | "codex" | "pi"): string {
  if (process.platform !== "win32" || path.basename(shimPath).toLowerCase() !== `${provider}.cmd`) {
    return shimPath;
  }

  // Version checks and drivers launch executables directly without a command shell.
  const shimDir = path.dirname(shimPath);
  const modulesDir =
    path.basename(shimDir) === ".bin" ? path.dirname(shimDir) : path.join(shimDir, "node_modules");
  if (provider === "claude") {
    const executable = path.join(modulesDir, "@anthropic-ai", "claude-code", "bin", "claude.exe");
    return isExecutableFile(executable) ? canonicalizeDiscoveredPath(executable) : shimPath;
  }

  if (provider === "pi") {
    for (const scope of ["@earendil-works", "@mariozechner"]) {
      const root = path.join(modulesDir, scope, "pi-coding-agent");
      try {
        const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
          bin?: { pi?: string };
        };
        if (manifest.bin?.pi) return realpathSync(path.join(root, manifest.bin.pi));
      } catch {
        // Try the other official package name.
      }
    }
    return shimPath;
  }

  const targets: Partial<Record<NodeJS.Architecture, string>> = {
    x64: "x86_64-pc-windows-msvc",
    arm64: "aarch64-pc-windows-msvc",
  };
  const target = targets[process.arch];
  if (!target) return shimPath;

  let entryPoint: string;
  try {
    entryPoint = realpathSync(path.join(modulesDir, "@openai", "codex", "bin", "codex.js"));
  } catch {
    return shimPath;
  }

  let vendorRoot = path.join(path.dirname(entryPoint), "..", "vendor");
  try {
    const platformPackage = createRequire(entryPoint).resolve(
      `@openai/codex-win32-${process.arch}/package.json`
    );
    vendorRoot = path.join(path.dirname(platformPackage), "vendor");
  } catch {
    // Older npm packages bundle the executable in the main package.
  }

  for (const binDir of ["bin", "codex"]) {
    const executable = path.join(vendorRoot, target, binDir, "codex.exe");
    if (isExecutableFile(executable)) return canonicalizeDiscoveredPath(executable);
  }
  return shimPath;
}

function resolveWindowsNodeShim(shimPath: string): string {
  if (process.platform !== "win32" || path.extname(shimPath).toLowerCase() !== ".cmd") {
    return shimPath;
  }
  try {
    if (statSync(shimPath).size > 8192) return shimPath;
    const shim = readFileSync(shimPath, "utf8");
    // npm passes the script path to Node followed by the original argument list.
    const target = shim.match(
      /"%dp0%[\\/](node_modules[\\/][^"%\r\n]+|\.\.[\\/][^"%\r\n]+)"\s+%\*/i
    )?.[1];
    if (!target) return shimPath;
    const shimDir = path.dirname(shimPath);
    const modulesDir =
      path.basename(shimDir).toLowerCase() === ".bin"
        ? path.dirname(shimDir)
        : path.join(shimDir, "node_modules");
    const script = path.resolve(shimDir, target);
    const relative = path.relative(modulesDir, script);
    if (
      !relative ||
      relative === ".." ||
      relative.startsWith("..\\") ||
      path.isAbsolute(relative)
    ) {
      return shimPath;
    }
    return statSync(script).isFile() &&
      (isNodeCliScript(script) || path.extname(script).toLowerCase() === ".exe")
      ? canonicalizeDiscoveredPath(script)
      : shimPath;
  } catch {
    return shimPath;
  }
}

function codexDesktopAppBundlePaths(): string[] {
  if (process.platform !== "darwin") return [];
  const home = os.homedir();
  const paths = [
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex",
    "/Applications/ChatGPT.app/Contents/Resources/codex",
    "/Applications/Codex.app/Contents/Resources/codex",
  ];
  if (home) {
    paths.push(
      path.join(
        home,
        "Applications",
        "ChatGPT.app",
        "Contents",
        "Resources",
        "codex-cli",
        "bin",
        "codex"
      ),
      path.join(home, "Applications", "ChatGPT.app", "Contents", "Resources", "codex"),
      path.join(home, "Applications", "Codex.app", "Contents", "Resources", "codex")
    );
  }
  return paths;
}

function zcodeDesktopAppBundlePaths(): string[] {
  if (process.platform === "linux") {
    return ["/opt/ZCode/zcode"];
  }
  if (process.platform !== "darwin") return [];
  const bundle = "ZCode.app/Contents/Resources/glm/zcode.cjs";
  const paths = [path.join("/Applications", bundle)];
  const home = os.homedir();
  if (home) {
    paths.push(path.join(home, "Applications", bundle));
  }
  return paths;
}

function codeartsNativeInstallerPaths(): string[] {
  const home = os.homedir();
  if (!home) return [];
  return [
    path.join(home, ".codeartsdoer", "installers", "codearts.cmd"),
    path.join(home, ".codeartsdoer", "installers", "codearts"),
  ];
}

interface DshBinDir {
  dirPath: string;
  name: string;
  mtimeMs: number;
}

function dshDesktopBinDirsIn(root: string): DshBinDir[] {
  if (!root || !isExistingDir(root)) return [];
  const dirs: DshBinDir[] = [];
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === "bin") continue;
      const binDir = path.join(root, entry.name, "bin");
      if (!isExistingDir(binDir)) continue;
      try {
        const st = statSync(path.join(root, entry.name));
        dirs.push({ dirPath: binDir, name: entry.name, mtimeMs: st.mtimeMs });
      } catch {
        // skip
      }
    }
  } catch {
    // ignore
  }
  const flatBin = path.join(root, "bin");
  if (isExistingDir(flatBin)) {
    dirs.push({ dirPath: flatBin, name: "", mtimeMs: 0 });
  }
  return dirs;
}

function dshDesktopAppBundlePaths(): string[] {
  const home = os.homedir();
  let appData = "";
  if (process.platform === "darwin" && home) {
    appData = path.join(home, "Library", "Application Support", "DSH Desktop");
  } else if (process.platform === "win32") {
    const winAppData = (process.env.APPDATA ?? "").trim();
    if (winAppData) {
      appData = path.join(winAppData, "DSH Desktop");
    } else if (home) {
      appData = path.join(home, "AppData", "Roaming", "DSH Desktop");
    }
  }

  const shimNames = process.platform === "win32" ? ["dsh.exe", "dsh.cmd", "dsh.bat"] : ["dsh"];
  const candidates: string[] = [];

  if (appData && isExistingDir(appData)) {
    const tiers: Array<{ dir: string; profiled: boolean }> = [
      { dir: "host-commands", profiled: true },
      { dir: "cli", profiled: false },
    ];
    for (const tier of tiers) {
      const tierRoot = path.join(appData, tier.dir);
      const payloadRoots: string[] = [];
      if (!tier.profiled) {
        payloadRoots.push(tierRoot);
      } else if (isExistingDir(tierRoot)) {
        try {
          for (const entry of readdirSync(tierRoot, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const genDir = path.join(tierRoot, entry.name, "generations");
            if (isExistingDir(genDir)) {
              payloadRoots.push(genDir);
            }
          }
        } catch {
          // ignore
        }
      }

      const binDirs: DshBinDir[] = [];
      for (const root of payloadRoots) {
        binDirs.push(...dshDesktopBinDirsIn(root));
      }
      binDirs.sort((a, b) => {
        if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
        return b.name.localeCompare(a.name);
      });
      for (const bd of binDirs) {
        for (const name of shimNames) {
          candidates.push(path.join(bd.dirPath, name));
        }
      }
    }
  }

  if (process.platform === "darwin") {
    const bundle =
      "DSH Desktop.app/Contents/Resources/app.asar.unpacked/node_modules/@deepseek-ai/dsh/lib/bin.js";
    candidates.push(path.join("/Applications", bundle));
    if (home) {
      candidates.push(path.join(home, "Applications", bundle));
    }
  }

  return candidates;
}

function findDesktopBundleFallback(spec: LocalCliSpec): string | null {
  let candidates: string[] = [];
  if (spec.provider === "codex") {
    candidates = codexDesktopAppBundlePaths();
  } else if (spec.provider === "dsh") {
    candidates = dshDesktopAppBundlePaths();
  } else if (spec.provider === "zcode") {
    candidates = zcodeDesktopAppBundlePaths();
  } else if (spec.provider === "codearts") {
    candidates = codeartsNativeInstallerPaths();
  } else if (
    process.platform === "win32" &&
    (spec.provider === "qoder" || spec.provider === "qoderclicn")
  ) {
    const home = os.homedir();
    if (home) {
      const settingsDir = spec.provider === "qoder" ? ".qoder" : ".qoder-cn";
      // The desktop launchers dispatch to this CLI, which is not always on PATH.
      candidates = [path.join(home, settingsDir, "bin", spec.command, `${spec.command}.exe`)];
    }
  }

  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Version Probing & Semver Gate (mirrors Multica's version.go + detectCLIVersion)
// ---------------------------------------------------------------------------

function parseSemver(version?: string): [number, number, number] | null {
  if (!version) return null;
  const match = version.match(/v?(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isVersionAtLeast(current: string | undefined, minVersion: string): boolean | null {
  const cur = parseSemver(current);
  const min = parseSemver(minVersion);
  if (!cur || !min) return null;
  for (let i = 0; i < 3; i += 1) {
    if (cur[i] !== min[i]) return cur[i] > min[i];
  }
  return true;
}

function extractVersionString(raw: string): string | undefined {
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    const semverMatch = line.match(/v?(\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?)/);
    if (semverMatch) {
      return semverMatch[1];
    }
  }
  return lines[0]?.slice(0, 48);
}

async function execVersionCommand(binaryPath: string, args: readonly string[]): Promise<string> {
  const { command, args: argv } = resolveCliInvocation(binaryPath, args);

  const { stdout, stderr } = await execFileAsync(command, argv, {
    cwd: os.tmpdir(),
    timeout: VERSION_PROBE_TIMEOUT_MS,
    maxBuffer: 256 * 1024,
  });
  return `${stdout}\n${stderr}`.trim();
}

async function detectCliVersion(
  spec: LocalCliSpec,
  binaryPath: string
): Promise<string | undefined> {
  const primaryArgs =
    spec.versionArgs && spec.versionArgs.length > 0 ? spec.versionArgs : ["--version"];
  const tryOrder: readonly (readonly string[])[] =
    spec.versionArgs && spec.versionArgs.length > 0 ? [primaryArgs, ["--version"]] : [primaryArgs];

  for (const args of tryOrder) {
    const startedAt = Date.now();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const output = await execVersionCommand(binaryPath, args);
        const extracted = extractVersionString(output);
        if (extracted) return extracted;
        break;
      } catch {
        // Retry once only on fast transient failures
        if (Date.now() - startedAt >= 1500) {
          break;
        }
      }
    }
  }
  return undefined;
}

export async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

function readEnvOverride(spec: LocalCliSpec): string | undefined {
  const primary = process.env[spec.envOverride]?.trim();
  if (primary) return primary;
  if (spec.altEnvOverride) {
    const alt = process.env[spec.altEnvOverride]?.trim();
    if (alt) return alt;
  }
  return undefined;
}

/**
 * Full 4-tier Multica-aligned local CLI discovery with concurrent version probing
 * and explicit skipped diagnostics.
 */
export async function probeLocalClisDetailed(options?: {
  forceRefreshShellCache?: boolean;
}): Promise<ProbeLocalClisResult> {
  interface DiscoveredCandidate {
    spec: LocalCliSpec;
    binaryPath: string;
    defaultModel?: string;
  }

  let shellResolvedPromise: Promise<Map<string, string>> | null = null;
  const getShellResolved = (): Promise<Map<string, string>> => {
    if (!shellResolvedPromise) {
      shellResolvedPromise = cachedShellResolvedAgents(Boolean(options?.forceRefreshShellCache));
    }
    return shellResolvedPromise;
  };

  const discovered: DiscoveredCandidate[] = [];

  for (const spec of LOCAL_CLI_CATALOG) {
    const override = readEnvOverride(spec);
    const commands = override ? [override] : listCommandNames(spec);
    const defaultModel = spec.modelEnv
      ? process.env[spec.modelEnv]?.trim() || undefined
      : undefined;

    // Tier 1 & 2: Direct path or PATH lookup
    let binaryPath = commands.map(resolveExecutableOnPath).find(Boolean) ?? null;

    // Explicit path overrides hard-miss rather than silently falling back
    const shellCommands = commands.filter(
      (command) => !command.includes("/") && !command.includes("\\")
    );
    if (!binaryPath && shellCommands.length > 0) {
      // Tier 3: Lazy single-fork interactive login shell lookup
      const shellMap = await getShellResolved();
      binaryPath = shellCommands.map((command) => shellMap.get(command)).find(Boolean) ?? null;
    }

    // Tier 4: Desktop App Bundle / native installer fallback (only when not overridden)
    const isQoderWindowsLauncher =
      process.platform === "win32" &&
      (spec.provider === "qoder" || spec.provider === "qoderclicn") &&
      Boolean(binaryPath && /\.(?:cmd|bat)$/i.test(binaryPath));
    if ((!binaryPath || isQoderWindowsLauncher) && !override) {
      binaryPath = findDesktopBundleFallback(spec) ?? binaryPath;
    }

    if (!binaryPath) continue;
    if (spec.provider === "claude" || spec.provider === "codex" || spec.provider === "pi") {
      binaryPath = resolveWindowsNpmShim(binaryPath, spec.provider);
    }
    if (!["agy", "claude", "codex"].includes(spec.protocol)) {
      binaryPath = resolveWindowsNodeShim(binaryPath);
    }

    discovered.push({ spec, binaryPath, defaultModel });
  }

  const probedOutcomes = await runWithConcurrency(
    discovered,
    VERSION_PROBE_CONCURRENCY,
    async (candidate): Promise<{ cli?: ProbedCli; skipped?: SkippedCli }> => {
      const { spec, binaryPath, defaultModel } = candidate;
      const version = await detectCliVersion(spec, binaryPath);

      if (spec.minVersion) {
        const meetsMin = isVersionAtLeast(version, spec.minVersion);
        if (meetsMin === false) {
          return {
            skipped: {
              provider: spec.provider,
              displayName: spec.displayName,
              command: spec.command,
              binaryPath,
              version,
              minVersion: spec.minVersion,
              reason: `版本 ${version ?? "unknown"} 低于最低要求 ${spec.minVersion}`,
            },
          };
        }
        if (meetsMin === null) {
          return {
            skipped: {
              provider: spec.provider,
              displayName: spec.displayName,
              command: spec.command,
              binaryPath,
              version,
              minVersion: spec.minVersion,
              reason: `无法解析版本号（需要 >= ${spec.minVersion}）`,
            },
          };
        }
      }

      return {
        cli: {
          provider: spec.provider,
          displayName: spec.displayName,
          binaryPath,
          version,
          ...(defaultModel ? { defaultModel } : {}),
        },
      };
    }
  );

  const clis: ProbedCli[] = [];
  const skipped: SkippedCli[] = [];
  for (const outcome of probedOutcomes) {
    if (outcome.cli) clis.push(outcome.cli);
    if (outcome.skipped) skipped.push(outcome.skipped);
  }

  return { clis, skipped };
}

export async function probeLocalClis(): Promise<ProbedCli[]> {
  const { clis } = await probeLocalClisDetailed();
  return clis;
}
