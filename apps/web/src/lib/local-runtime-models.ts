import { isGlmModelWithThreeEffortLevels, type RuntimeModelOption } from "@kova/protocol";

interface LocalModelChoice {
  id: string | null;
  name: string;
  variants: RuntimeModelOption[];
}

function withoutContextSuffix(name: string): string {
  return name.replace(/\s*\[1m\]$/i, "");
}

export function resolveClaudeModelId(
  modelId: string | null | undefined,
  models: readonly RuntimeModelOption[] | undefined
): string | undefined {
  return modelId && modelId !== "default" && models?.some((model) => model.id === modelId)
    ? modelId
    : undefined;
}

export function getLocalRuntimeModelName(
  model: Pick<RuntimeModelOption, "name" | "resolvedModel">
): string {
  return withoutContextSuffix(model.resolvedModel ?? model.name);
}

export function groupLocalRuntimeModels(
  models: RuntimeModelOption[],
  defaultModelId?: string
): LocalModelChoice[] {
  const defaultModel = models.find(({ id }) => id === defaultModelId);
  const defaultName =
    defaultModel && (defaultModel.id !== "default" || defaultModel.resolvedModel)
      ? getLocalRuntimeModelName(defaultModel)
      : defaultModelId && defaultModelId !== "default"
        ? withoutContextSuffix(defaultModelId)
        : "默认模型";
  const defaultKey = withoutContextSuffix(
    defaultModel?.resolvedModel ?? defaultModelId ?? "default"
  ).toLowerCase();
  const defaultChoice: LocalModelChoice = {
    id: null,
    name: defaultName,
    variants: [],
  };
  const groups = new Map([[defaultKey, defaultChoice]]);

  for (const model of models) {
    const key = withoutContextSuffix(model.resolvedModel ?? model.id).toLowerCase();
    const choice = groups.get(key);
    if (!choice) {
      groups.set(key, { id: model.id, name: getLocalRuntimeModelName(model), variants: [model] });
      continue;
    }

    // Prefer the native model ID when the CLI advertises both that ID and aliases.
    if (
      choice.id !== null &&
      !model.resolvedModel &&
      choice.variants.every((m) => m.resolvedModel)
    ) {
      choice.id = model.id;
      choice.name = getLocalRuntimeModelName(model);
    }
    choice.variants.push(model);
  }

  return [...groups.values()];
}

export function getLocalReasoningLevel(effort: string): string {
  return effort === "none" ? "off" : effort;
}

export function getLocalModelReasoningEfforts(model?: RuntimeModelOption): readonly string[] {
  const advertised = model?.reasoningEfforts ?? [];
  return isGlmModelWithThreeEffortLevels(model)
    ? advertised.filter((effort) => effort === "low" || effort === "high" || effort === "max")
    : advertised;
}

export function resolveLocalReasoningEffort(
  level: string,
  model?: RuntimeModelOption
): string | null | undefined {
  // Saved selections from the CLI's broader list fall back to the configured default.
  if (isGlmModelWithThreeEffortLevels(model) && (level === "medium" || level === "xhigh")) {
    return null;
  }

  const availableEfforts = getLocalModelReasoningEfforts(model);
  if (availableEfforts.includes(level)) return level;
  const canonicalLevel = getLocalReasoningLevel(level);
  return availableEfforts.find((effort) => getLocalReasoningLevel(effort) === canonicalLevel);
}
