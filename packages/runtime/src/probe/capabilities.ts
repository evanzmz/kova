import { LOCAL_CLI_CATALOG, type RuntimeModelOption } from "@kova/protocol";
import { probeLocalClisDetailed, runWithConcurrency } from "./index.js";
import { probeRuntimeModelCatalog } from "./model-catalog.js";

/** Read local catalogs without starting an inference turn. */
export async function probeLocalCliCapabilities(cwd: string, clientVersion: string) {
  const { clis, skipped } = await probeLocalClisDetailed({ forceRefreshShellCache: true });
  const detected = new Map(clis.map((cli) => [cli.provider, cli]));
  const skippedByProvider = new Map(skipped.map((item) => [item.provider, item]));

  return runWithConcurrency(LOCAL_CLI_CATALOG, 4, async (spec) => {
    const cli = detected.get(spec.provider);
    const skipped = skippedByProvider.get(spec.provider);
    const entry = {
      provider: spec.provider,
      name: spec.displayName,
      command: spec.command,
      protocol: spec.protocol,
      detection: cli
        ? ("detected" as const)
        : skipped
          ? ("skipped" as const)
          : ("missing" as const),
      version: cli?.version ?? skipped?.version,
      skipReason: skipped?.reason,
    };
    if (!cli) return entry;

    let catalogFailed = false;
    const catalog = await probeRuntimeModelCatalog(cli, cwd, clientVersion).catch(() => {
      catalogFailed = true;
      return undefined;
    });
    const hasDriver = spec.acpArgs || (spec.protocol !== "external" && spec.protocol !== "zcode");
    return {
      ...entry,
      chat: catalog?.acpSessionVerified
        ? ("acp-session-verified" as const)
        : hasDriver
          ? ("driver-present" as const)
          : ("no-driver-verified" as const),
      catalog: catalog
        ? ("reported" as const)
        : catalogFailed
          ? ("probe-failed" as const)
          : ("unreported" as const),
      models: catalog?.models ?? ([] as RuntimeModelOption[]),
      defaultModel: catalog?.defaultModel,
      sessionReasoning: catalog?.sessionReasoning,
    };
  });
}
