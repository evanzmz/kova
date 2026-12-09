import { createInterface } from "node:readline";
import { isRuntimeReasoningEffort, type RuntimeModelOption } from "@kova/protocol";
import { killProcessTree, spawnIsolatedCli } from "../drivers/shared.js";

interface ClaudeModel {
  value?: unknown;
  displayName?: unknown;
  resolvedModel?: unknown;
  supportsEffort?: boolean;
  supportedEffortLevels?: unknown[];
}

interface ClaudeSettings {
  applied?: { model?: unknown; effort?: unknown; apiProvider?: unknown };
  effective?: { env?: { ANTHROPIC_BASE_URL?: unknown } };
}

interface ClaudeControlResponse {
  type?: string;
  response?: {
    subtype?: string;
    request_id?: string;
    response?: ClaudeSettings & { models?: ClaudeModel[] };
  };
}

function modelKey(id: string): string {
  return id.replace(/\s*\[1m\]$/i, "").toLowerCase();
}

function modelTarget(model: RuntimeModelOption): string {
  return model.resolvedModel ?? model.id;
}

function isGlmModelWithThreeEffortLevels(model: RuntimeModelOption): boolean {
  // https://docs.bigmodel.cn/api-reference/模型-api/对话补全
  return /^glm-(?:5\.4|5\.3(?:-flash(?:x(?:-legal)?)?)?)$/.test(modelKey(modelTarget(model)));
}

function isGlmCodingPlanEndpoint(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "open.bigmodel.cn" || url.hostname === "api.z.ai") &&
      /^\/api\/anthropic\/?$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

function usesGlmCodingPlan(settings: ClaudeSettings): boolean {
  const inheritedUrl = process.env.ANTHROPIC_BASE_URL;
  const settingsUrl = settings.effective?.env?.ANTHROPIC_BASE_URL;
  return (
    (!settings.applied?.apiProvider || settings.applied.apiProvider === "firstParty") &&
    isGlmCodingPlanEndpoint(inheritedUrl ?? settingsUrl) &&
    (inheritedUrl === undefined ||
      settingsUrl === undefined ||
      isGlmCodingPlanEndpoint(settingsUrl))
  );
}

function inferAutomaticEffort(
  model: RuntimeModelOption,
  settings: ClaudeSettings
): string | undefined {
  const applied = settings.applied;
  if (typeof applied?.model !== "string") return undefined;
  if (modelKey(applied.model) !== modelKey(modelTarget(model))) return undefined;

  let effort = applied.effort;
  if (isGlmModelWithThreeEffortLevels(model) && usesGlmCodingPlan(settings)) {
    // Z.ai's Anthropic-compatible endpoint folds these values into GLM's native levels.
    if (effort === "xhigh" || effort === null || effort === "auto" || effort === "unset") {
      effort = "max";
    } else if (effort === "medium") {
      effort = "high";
    }
  }
  if (effort === "auto" || effort === "unset") return undefined;
  return isRuntimeReasoningEffort(effort) && model.reasoningEfforts?.includes(effort)
    ? effort
    : undefined;
}

function applyConfiguredModel(models: Map<string, RuntimeModelOption>, settings: ClaudeSettings) {
  const appliedModel = settings.applied?.model;
  if (typeof appliedModel !== "string" || !appliedModel.trim()) return;

  const originalDefault = models.get("default");
  const activeKey = modelKey(appliedModel);
  const match =
    models.get(appliedModel) ??
    [...models.values()].find((model) => modelKey(modelTarget(model)) === activeKey);
  const configuredModel: RuntimeModelOption = {
    ...match,
    id: "default",
    name: appliedModel,
    resolvedModel: appliedModel,
  };
  configuredModel.automaticReasoningEffort = inferAutomaticEffort(configuredModel, settings);
  models.set("default", configuredModel);

  // The CLI's recommended entry can differ from the model used without --model.
  // Keep its target available if no other entry already resolves to it.
  const recommended = originalDefault?.resolvedModel;
  if (
    recommended &&
    ![...models.values()].some((model) => modelKey(modelTarget(model)) === modelKey(recommended))
  ) {
    models.set(recommended, { ...originalDefault, id: recommended, name: recommended });
  }
}

export async function probeClaudeCatalog(
  binaryPath: string,
  cwd: string
): Promise<{ models: RuntimeModelOption[]; defaultModel?: string } | undefined> {
  return new Promise((resolve) => {
    const child = spawnIsolatedCli(
      binaryPath,
      [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--no-session-persistence",
        "--tools",
        "",
        "--strict-mcp-config",
        "--mcp-config",
        '{"mcpServers":{}}',
        "--settings",
        '{"disableAllHooks":true}',
      ],
      cwd
    );
    child.stderr.resume();
    const lines = createInterface({ input: child.stdout });
    const initId = "kova-model-catalog";
    const settingsId = "kova-model-settings";
    const switchId = "kova-model-switch";
    let models: Map<string, RuntimeModelOption> | undefined;
    let candidates: IterableIterator<RuntimeModelOption> | undefined;
    let selected: RuntimeModelOption | undefined;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      killProcessTree(child, { force: true });
      child.stdin.destroy();
      resolve(
        models
          ? { models: [...models.values()], defaultModel: models.get("default")?.id }
          : undefined
      );
    };
    const timer = setTimeout(finish, 8_000);
    child.once("error", () => finish());
    child.once("close", () => finish());
    child.stdin.once("error", () => finish());

    const probeNextModel = () => {
      selected = candidates?.next().value;
      if (!selected) return finish();
      send(switchId, { subtype: "set_model", model: selected.id });
    };

    lines.on("line", (line) => {
      let message: ClaudeControlResponse;
      try {
        message = JSON.parse(line) as ClaudeControlResponse;
      } catch {
        return;
      }
      if (message?.type !== "control_response" || !message.response) return;
      const { request_id: requestId, subtype, response } = message.response;
      if (requestId === switchId && selected) {
        if (subtype !== "success") return probeNextModel();
        return send(settingsId, { subtype: "get_settings" });
      }
      if (requestId === settingsId && models) {
        if (selected) {
          if (subtype === "success" && response) {
            selected.automaticReasoningEffort = inferAutomaticEffort(selected, response);
          }
        } else {
          if (subtype !== "success" || !response) return finish();
          if (usesGlmCodingPlan(response)) {
            for (const model of models.values()) {
              if (isGlmModelWithThreeEffortLevels(model)) {
                model.reasoningEfforts = ["low", "high", "max"].filter((effort) =>
                  model.reasoningEfforts?.includes(effort)
                );
              }
            }
          }
          applyConfiguredModel(models, response);
          candidates = [...models.values()]
            .filter((model) => model.id !== "default" && model.reasoningEfforts?.length)
            .values();
        }
        return probeNextModel();
      }
      if (requestId !== initId || models) return;
      const entries = response?.models;
      if (subtype !== "success" || !Array.isArray(entries)) return finish();

      models = new Map<string, RuntimeModelOption>();
      for (const entry of entries.slice(0, 100)) {
        if (typeof entry?.value !== "string" || !entry.value.trim()) continue;
        const id = entry.value.trim();
        const resolvedModel =
          typeof entry.resolvedModel === "string" ? entry.resolvedModel.trim() : "";
        const displayName = typeof entry.displayName === "string" ? entry.displayName.trim() : "";
        const reasoningEfforts =
          entry.supportsEffort !== false && Array.isArray(entry.supportedEffortLevels)
            ? entry.supportedEffortLevels.filter(isRuntimeReasoningEffort)
            : undefined;
        models.set(id, {
          id,
          name: displayName || id,
          resolvedModel:
            resolvedModel.toLowerCase() !== id.toLowerCase()
              ? resolvedModel || undefined
              : undefined,
          reasoningEfforts,
        });
      }
      send(settingsId, { subtype: "get_settings" });
    });

    // The control requests change only this probe process and never start a turn.
    const send = (requestId: string, request: object) =>
      child.stdin.write(
        JSON.stringify({ type: "control_request", request_id: requestId, request }) + "\n"
      );
    send(initId, { subtype: "initialize", hooks: {} });
  });
}
