import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolveCliInvocation } from "../drivers/cli-invocation.js";
import { isRuntimeReasoningEffort, type RuntimeModelOption } from "@kova/protocol";

const MAX_MODELS = 100;
const MODEL_PROBE_TIMEOUT_MS = 8_000;

interface CodexCatalog {
  models: RuntimeModelOption[];
  defaultModel?: string;
}

interface CodexModel extends RuntimeModelOption {
  catalogDefaultEffort?: string;
}

interface CatalogResponse {
  id?: number;
  error?: unknown;
  result?: {
    config?: { model?: unknown; model_reasoning_effort?: unknown };
    data?: Array<{
      model?: unknown;
      displayName?: unknown;
      hidden?: boolean;
      isDefault?: boolean;
      defaultReasoningEffort?: unknown;
      supportedReasoningEfforts?: Array<{ reasoningEffort?: unknown }>;
    }>;
    nextCursor?: string | null;
  };
}

export async function probeCodexCatalog(
  binaryPath: string,
  cwd: string,
  clientVersion: string
): Promise<CodexCatalog | undefined> {
  return new Promise((resolve) => {
    const launch = resolveCliInvocation(binaryPath, ["app-server", "--listen", "stdio://"]);
    const child = spawn(launch.command, launch.args, {
      cwd,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = createInterface({ input: child.stdout });
    const models = new Map<string, CodexModel>();
    let listRequestId = 2;
    let configuredModel: string | undefined;
    let configuredEffort: unknown;
    let recommendedModel: string | undefined;
    let configRead = false;
    let configAvailable = false;
    let catalogRead = false;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      child.kill();
      resolve(
        catalogRead
          ? {
              models: [...models.values()].map(({ catalogDefaultEffort, ...model }) => {
                if (!configAvailable) return model;
                const effort = configuredEffort ?? catalogDefaultEffort;
                return isRuntimeReasoningEffort(effort) && model.reasoningEfforts?.includes(effort)
                  ? { ...model, automaticReasoningEffort: effort }
                  : model;
              }),
              defaultModel: configuredModel ?? recommendedModel,
            }
          : undefined
      );
    };
    const timer = setTimeout(finish, MODEL_PROBE_TIMEOUT_MS);
    child.once("error", () => finish());
    child.once("close", () => finish());
    child.stdin.once("error", () => finish());

    const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
    const listModels = (cursor?: string) =>
      send({
        id: ++listRequestId,
        method: "model/list",
        params: { cursor, limit: MAX_MODELS - models.size, includeHidden: false },
      });

    lines.on("line", (line) => {
      let response: CatalogResponse;
      try {
        response = JSON.parse(line) as CatalogResponse;
      } catch {
        return;
      }
      if (response?.id === 1) {
        if (response.error || !response.result) return finish();
        send({ method: "initialized" });
        send({ id: 2, method: "config/read", params: { cwd, includeLayers: false } });
        listModels();
        return;
      }
      if (response?.id === 2) {
        const config = response.result?.config;
        const model = config?.model;
        if (typeof model === "string" && model.trim()) configuredModel = model.trim();
        configAvailable = Boolean(config);
        configuredEffort = config?.model_reasoning_effort;
        configRead = true;
        if (catalogRead) finish();
        return;
      }
      if (response?.id !== listRequestId) return;
      if (response.error || !response.result) return finish();
      if (!Array.isArray(response.result.data)) return finish();

      for (const entry of response.result.data) {
        if (models.size >= MAX_MODELS) break;
        if (entry?.hidden || typeof entry?.model !== "string" || !entry.model.trim()) continue;
        const id = entry.model.trim();
        const name = typeof entry.displayName === "string" ? entry.displayName.trim() : "";
        const reasoningEfforts = Array.isArray(entry.supportedReasoningEfforts)
          ? entry.supportedReasoningEfforts
              .map((option) => option?.reasoningEffort)
              .filter(isRuntimeReasoningEffort)
          : undefined;
        models.set(id, {
          id,
          name: name || id,
          reasoningEfforts,
          catalogDefaultEffort: isRuntimeReasoningEffort(entry.defaultReasoningEffort)
            ? entry.defaultReasoningEffort
            : undefined,
        });
        if (entry.isDefault) recommendedModel = id;
      }
      const nextCursor = response.result.nextCursor;
      if (typeof nextCursor === "string" && nextCursor && models.size < MAX_MODELS) {
        listModels(nextCursor);
      } else {
        catalogRead = true;
        if (configRead) finish();
      }
    });

    send({
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "kova", version: clientVersion } },
    });
  });
}
