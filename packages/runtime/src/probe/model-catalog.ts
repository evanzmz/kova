import {
  getLocalCliSpec,
  type RuntimeModelOption,
  type RuntimeReasoningOptions,
} from "@kova/protocol";
import type { ProbedCli } from "../types.js";
import { probeAcpCatalog } from "./acp-models.js";
import { readCliOutput } from "./cli-output.js";
import { probeClaudeCatalog } from "./claude-models.js";
import { probeCodexCatalog } from "./codex-models.js";
import { probePiCatalog } from "./pi-models.js";

const HELP_CACHE_MS = 10 * 60_000;
const CATALOG_TTL_MS = 10 * 60_000;
const CATALOG_RETRY_MS = 2 * 60_000;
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

  const output = await readCliOutput(cli.binaryPath, ["--help"], cwd, 4000);
  const help = output?.split(/\r?\n/).map((line) => line.trim());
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
  onEffortsReady?: (catalog: RuntimeModelCatalog) => void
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
  const discoveredAcpArgs =
    spec.acpArgs ?? (spec.protocol === "acp" ? ["acp"] : await discoverAcpArgs(cli, cwd));
  if (!discoveredAcpArgs) return undefined;
  const verified = (catalog: RuntimeModelCatalog) => ({
    ...catalog,
    acpSessionVerified: true,
    discoveredAcpArgs,
  });
  const catalog = await probeAcpCatalog(
    cli.binaryPath,
    { ...spec, acpArgs: discoveredAcpArgs },
    cwd,
    clientVersion,
    cli.version,
    onEffortsReady && ((snapshot) => onEffortsReady(verified(snapshot)))
  );
  return catalog && verified(catalog);
}

export function createRuntimeCatalogCache(
  cwd: string,
  clientVersion: string,
  onUpdate: () => void
) {
  interface Entry {
    key: string;
    binaryPath: string;
    expires: number;
    catalog?: RuntimeModelCatalog;
    pending?: Promise<RuntimeModelCatalog | undefined>;
  }
  const entries = new Map<ProbedCli["provider"], Entry>();

  return {
    async read(cli: ProbedCli) {
      const key = JSON.stringify([cli.binaryPath, cli.version]);
      const cached = entries.get(cli.provider);
      const previous = cached?.key === key ? cached : undefined;
      if (previous && previous.expires > Date.now()) return previous.pending ?? previous.catalog;
      const entry: Entry = {
        key,
        binaryPath: cli.binaryPath,
        catalog: previous?.catalog,
        expires: Infinity,
      };
      entries.set(cli.provider, entry);
      let enriched = false;
      entry.pending = probeRuntimeModelCatalog(cli, cwd, clientVersion, (catalog) => {
        if (entries.get(cli.provider) !== entry) return;
        enriched = true;
        entry.catalog = catalog;
        onUpdate();
      }).then(
        (catalog) => {
          if (!enriched) entry.catalog = catalog;
          entry.expires = Date.now() + (catalog ? CATALOG_TTL_MS : CATALOG_RETRY_MS);
          entry.pending = undefined;
          return entry.catalog;
        },
        () => {
          entry.expires = Date.now() + CATALOG_RETRY_MS;
          entry.pending = undefined;
          return entry.catalog;
        }
      );
      return entry.pending;
    },
    retain(clis: readonly ProbedCli[]) {
      const detected = new Set(clis.map(({ provider }) => provider));
      for (const provider of entries.keys()) {
        if (!detected.has(provider)) entries.delete(provider);
      }
    },
    launchArgs(provider: ProbedCli["provider"], binaryPath?: string) {
      const entry = entries.get(provider);
      return entry?.binaryPath === binaryPath ? entry?.catalog?.discoveredAcpArgs : undefined;
    },
  };
}
