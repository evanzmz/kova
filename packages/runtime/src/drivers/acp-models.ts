import { isRuntimeReasoningEffort, type RuntimeModelOption } from "@kova/protocol";

type AcpRequest = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number | null
) => Promise<unknown>;

export const ACP_MODEL_CLIENT_CAPABILITIES = {
  session: { configOptions: { boolean: {} } },
};

export function asAcpRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function readAcpOptionsUpdate(message: Record<string, unknown>) {
  if (message.method !== "session/update") return undefined;
  const params = asAcpRecord(message.params);
  const update = asAcpRecord(params?.update);
  if (
    typeof params?.sessionId !== "string" ||
    update?.sessionUpdate !== "config_option_update" ||
    !Array.isArray(update.configOptions)
  ) {
    return undefined;
  }
  return { sessionId: params.sessionId, configOptions: update.configOptions as unknown[] };
}

function readChoices(
  values: unknown,
  idField: string,
  includeModelEfforts = false
): RuntimeModelOption[] {
  const models = new Map<string, RuntimeModelOption>();
  for (const value of Array.isArray(values) ? values : []) {
    const entry = asAcpRecord(value);
    const id = entry?.[idField];
    if (typeof id !== "string" || !id.trim() || id.length > 200 || models.has(id)) continue;
    const name = typeof entry?.name === "string" ? entry.name.trim() : "";
    const model: RuntimeModelOption = { id, name: name || id };
    if (includeModelEfforts) {
      const metadata = asAcpRecord(entry?._meta);
      // Some ACP agents include per-model efforts in their model option metadata.
      if (metadata?.supportsReasoning === false) {
        model.reasoningEfforts = [];
      } else if (Array.isArray(metadata?.effortOptions)) {
        model.reasoningEfforts = [
          ...new Set(
            metadata.effortOptions
              .map((effort: unknown) => asAcpRecord(effort)?.value)
              .filter(isRuntimeReasoningEffort)
          ),
        ];
      }
    }
    models.set(id, model);
    if (models.size === 100) break;
  }
  return [...models.values()];
}

function readAcpOption(session: unknown, category: "model" | "thought_level") {
  const configOptions = asAcpRecord(session)?.configOptions;
  if (!Array.isArray(configOptions)) return undefined;
  const options = configOptions.map(asAcpRecord);
  return (
    options.find((option) => option?.category === category && typeof option.id === "string") ??
    options.find((option) => option?.category === undefined && option?.id === category)
  );
}

function readAcpSelect(session: unknown, category: "model" | "thought_level") {
  const option = readAcpOption(session, category);
  if (option?.type !== "select" || typeof option.id !== "string") return undefined;
  const choices = Array.isArray(option.options)
    ? option.options.flatMap((entry: unknown) => {
        const group = asAcpRecord(entry)?.options;
        return Array.isArray(group) ? group : [entry];
      })
    : [];
  return {
    id: option.id,
    current: typeof option.currentValue === "string" ? option.currentValue : undefined,
    options: readChoices(choices, "value", category === "model"),
  };
}

function readAcpThoughtLevel(session: unknown) {
  const setting = readAcpOption(session, "thought_level");
  if (
    setting?.type === "boolean" &&
    typeof setting.id === "string" &&
    typeof setting.currentValue === "boolean"
  ) {
    return {
      id: setting.id,
      current: setting.currentValue ? "enabled" : "off",
      levels: ["off", "enabled"],
      isBoolean: true,
    };
  }
  const select = readAcpSelect(session, "thought_level");
  return (
    select && {
      id: select.id,
      current: select.current,
      levels: select.options.map(({ id }) => id).filter(isRuntimeReasoningEffort),
      isBoolean: false,
    }
  );
}

export function readAcpModels(session: unknown): {
  models: RuntimeModelOption[];
  defaultModel?: string;
} {
  const config = readAcpSelect(session, "model");
  const legacy = asAcpRecord(asAcpRecord(session)?.models);
  const current = config?.current ?? legacy?.currentModelId;
  return {
    models: config?.options.length
      ? config.options
      : readChoices(legacy?.availableModels, "modelId", true),
    defaultModel: typeof current === "string" && current.trim() ? current : undefined,
  };
}

export function readAcpEfforts(session: unknown) {
  const option = readAcpThoughtLevel(session);
  const reasoningEfforts = option?.levels;
  return {
    reasoningEfforts,
    automaticReasoningEffort:
      option?.current && reasoningEfforts?.includes(option.current) ? option.current : undefined,
  };
}

async function setAcpModel(
  request: AcpRequest,
  sessionId: string,
  state: unknown,
  modelId: string,
  timeout: number
) {
  if (readAcpModels(state).defaultModel === modelId) return state;
  const option = readAcpSelect(state, "model");
  if (option) {
    const changed = await request(
      "session/set_config_option",
      { sessionId, configId: option.id, value: modelId },
      timeout
    );
    return { ...asAcpRecord(state), ...asAcpRecord(changed) };
  }
  await request("session/set_model", { sessionId, modelId }, timeout);
  const session = asAcpRecord(state);
  return { ...session, models: { ...asAcpRecord(session?.models), currentModelId: modelId } };
}

export async function configureAcpSession(
  request: AcpRequest,
  sessionId: string,
  state: unknown,
  modelId: string | undefined,
  effort: string | undefined,
  startup: { model: boolean; effort: boolean },
  timeout: number
) {
  let session = state;
  if (modelId) {
    const supportsSelection = readAcpModels(session).models.length > 0;
    if (!startup.model) {
      try {
        session = await setAcpModel(request, sessionId, session, modelId, timeout);
      } catch (error) {
        if (supportsSelection || effort) throw error;
      }
    }
    const current = readAcpModels(session).defaultModel;
    if ((supportsSelection || startup.model || effort) && current !== modelId) {
      throw new Error("本地 CLI 未确认所选模型，请刷新模型配置后重试");
    }
  }
  if (!effort) return session;
  const choice = readAcpThoughtLevel(session);
  if (!choice) {
    throw new Error("本地 CLI 尚未上报思考档位，无法应用所选强度。请稍后重试或改回自动档");
  }
  if (!choice.levels.includes(effort)) {
    throw new Error("本地 CLI 当前模型不支持所选思考强度");
  }
  if (choice.current === effort) return session;
  if (startup.effort) throw new Error("本地 CLI 未确认所选思考强度");
  const changed = await request(
    "session/set_config_option",
    {
      sessionId,
      configId: choice.id,
      ...(choice.isBoolean ? { type: "boolean", value: effort === "enabled" } : { value: effort }),
    },
    timeout
  );
  if (readAcpThoughtLevel(changed)?.current !== effort) {
    throw new Error("本地 CLI 未确认所选思考强度");
  }
  return { ...asAcpRecord(session), ...asAcpRecord(changed) };
}
