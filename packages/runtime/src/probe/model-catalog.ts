import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  getLocalCliSpec,
  type RuntimeModelOption,
  type RuntimeReasoningOptions,
} from "@kova/protocol";
import { resolveCliInvocation } from "../drivers/cli-invocation.js";
import type { ProbedCli } from "../types.js";
import { probeAcpCatalog } from "./acp-models.js";
import { probeClaudeCatalog } from "./claude-models.js";
import { probeCodexCatalog } from "./codex-models.js";
import { probePiCatalog } from "./pi-models.js";

const execFileAsync = promisify(execFile);
const HELP_CACHE_MS = 10 * 60_000;
const acpHelpCache = new Map<
  ProbedCli["provider"],
  {
    key: string;
    expires: number;
    args?: readonly string[];
  }
>();

interface RuntimeModelCatalog {
  models: RuntimeModelOption[];
  defaultModel?: string;
  sessionReasoning?: RuntimeReasoningOptions;
  acpSessionVerified?: boolean;
  discoveredAcpArgs?: readonly string[];
}

async function discoverAcpArgs(
  cli: ProbedCli,
  cwd: string
): Promise<readonly string[] | undefined> {
  const key = JSON.stringify([cli.binaryPath, cli.version, cwd]);
  const cached = acpHelpCache.get(cli.provider);
  if (cached?.key === key && cached.expires > Date.now()) return cached.args;

  const launch = resolveCliInvocation(cli.binaryPath, ["--help"]);
  const output = await execFileAsync(launch.command, launch.args, {
    cwd,
    windowsHide: true,
    timeout: 4000,
    maxBuffer: 256 * 1024,
  }).catch(() => undefined);
  const help = output?.stdout
    .concat("\n", output.stderr)
    .split(/\r?\n/)
    .map((line) => line.trim());
  let args: readonly string[] | undefined;
  if (help?.some((line) => /^(?:-\w,?\s+)?--acp(?:\s|$)/.test(line))) {
    args = ["--acp"];
  } else if (help?.some((line) => /^(?:-\w,?\s+)?--experimental-acp(?:\s|$)/.test(line))) {
    args = ["--experimental-acp"];
  } else if (
    help?.some((line) =>
      /^acp(?:\s+\[options\])?(?:\s{2,}.*\b(?:ACP|Agent Client Protocol)\b|$)/i.test(line)
    )
  ) {
    args = ["acp"];
  }
  if (output) acpHelpCache.set(cli.provider, { key, args, expires: Date.now() + HELP_CACHE_MS });
  return args;
}

export async function probeRuntimeModelCatalog(
  cli: ProbedCli,
  cwd: string,
  clientVersion: string,
  onEffortsReady?: () => void
): Promise<RuntimeModelCatalog | undefined> {
  const spec = getLocalCliSpec(cli.provider);
  switch (spec?.protocol) {
    case "codex":
      return probeCodexCatalog(cli.binaryPath, cwd, clientVersion);
    case "claude":
      return probeClaudeCatalog(cli.binaryPath, cwd);
    case "pi":
      return probePiCatalog(cli.binaryPath, cwd, cli.version, onEffortsReady);
  }
  if (!spec) return undefined;
  if (spec.protocol === "acp" || spec.acpArgs) {
    const catalog = await probeAcpCatalog(
      cli.binaryPath,
      spec,
      cwd,
      clientVersion,
      cli.version,
      onEffortsReady
    );
    return catalog && { ...catalog, acpSessionVerified: true };
  }
  const discoveredAcpArgs = await discoverAcpArgs(cli, cwd);
  if (!discoveredAcpArgs) return undefined;
  const catalog = await probeAcpCatalog(
    cli.binaryPath,
    { ...spec, acpArgs: discoveredAcpArgs },
    cwd,
    clientVersion,
    cli.version,
    onEffortsReady
  );
  return catalog && { ...catalog, acpSessionVerified: true, discoveredAcpArgs };
}
