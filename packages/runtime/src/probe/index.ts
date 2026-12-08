import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { LocalCliProvider, ProbedCli } from "../types.js";

const execFileAsync = promisify(execFile);

interface CliSpec {
  provider: LocalCliProvider;
  command: string;
  displayName: string;
  envOverride: string;
}

const CLI_SPECS: readonly CliSpec[] = [
  {
    provider: "codex",
    command: "codex",
    displayName: "Codex CLI",
    envOverride: "KOVA_CODEX_PATH",
  },
  {
    provider: "claude",
    command: "claude",
    displayName: "Claude Code",
    envOverride: "KOVA_CLAUDE_PATH",
  },
  {
    provider: "pi",
    command: "pi",
    displayName: "Pi CLI",
    envOverride: "KOVA_PI_PATH",
  },
];

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findOnPath(cmd: string): string | null {
  if (cmd.includes("/") || cmd.includes("\\")) {
    return isExecutable(cmd) ? cmd : null;
  }
  const pathEnv = process.env.PATH ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const home = os.homedir();
  const extraDirs = [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".npm-global", "bin"),
  ];

  const seen = new Set<string>();
  for (const dir of [...dirs, ...extraDirs]) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const candidate = path.join(dir, cmd);
    if (isExecutable(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function resolveViaLoginShell(cmd: string): Promise<string | null> {
  if (process.platform === "win32") return null;
  const shell = process.env.SHELL || "/bin/zsh";
  try {
    const { stdout } = await execFileAsync(shell, ["-lc", `command -v ${cmd}`], {
      timeout: 3000,
    });
    const resolved = stdout.trim().split("\n").pop()?.trim();
    if (resolved && isExecutable(resolved)) {
      return resolved;
    }
  } catch {
    // Not found in login shell PATH
  }
  return null;
}

async function detectVersion(binaryPath: string): Promise<string | undefined> {
  try {
    const { stdout, stderr } = await execFileAsync(binaryPath, ["--version"], {
      timeout: 3000,
    });
    const combined = `${stdout}\n${stderr}`.trim();
    const firstLine = combined
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean);
    if (!firstLine) return undefined;
    const semverMatch = firstLine.match(/\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?/);
    return semverMatch ? semverMatch[0] : firstLine.slice(0, 40);
  } catch {
    return undefined;
  }
}

export async function probeLocalClis(): Promise<ProbedCli[]> {
  const results: ProbedCli[] = [];

  for (const spec of CLI_SPECS) {
    const override = process.env[spec.envOverride]?.trim();
    const targetCmd = override || spec.command;

    let binaryPath = findOnPath(targetCmd);
    if (!binaryPath && !override) {
      binaryPath = await resolveViaLoginShell(spec.command);
    }

    if (!binaryPath) continue;

    const version = await detectVersion(binaryPath);
    results.push({
      provider: spec.provider,
      displayName: spec.displayName,
      binaryPath,
      version,
    });
  }

  return results;
}
