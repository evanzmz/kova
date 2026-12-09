import type { RuntimeModelOption, RuntimeReasoningOptions } from "@kova/protocol";

interface LocalModelChoice {
  id: string | null;
  name: string;
  variants: RuntimeModelOption[];
}

const codeBuddyModelVariants = new Map([
  ["hy4flash-free", "免费版"],
  ["hy4flash", "普通版"],
]);

function withoutContextSuffix(name: string): string {
  return name.replace(/\s*\[1m\]$/i, "");
}

export function resolveAdvertisedModelId(
  modelId: string | null | undefined,
  models: readonly RuntimeModelOption[] | undefined
): string | undefined {
  return modelId && models?.some((model) => model.id === modelId) ? modelId : undefined;
}

export function getLocalRuntimeModelName(
  model: Pick<RuntimeModelOption, "id" | "name" | "resolvedModel">,
  provider: string
): string {
  if (provider === "claude") return withoutContextSuffix(model.resolvedModel ?? model.name);
  const variant = provider === "codebuddy" ? codeBuddyModelVariants.get(model.id) : undefined;
  return variant ? model.name + "（" + variant + "）" : model.name;
}

export function groupLocalRuntimeModels(
  models: RuntimeModelOption[],
  defaultModelId: string | undefined,
  provider: string
): LocalModelChoice[] {
  const isClaude = provider === "claude";
  const getName = (model: RuntimeModelOption) => getLocalRuntimeModelName(model, provider);
  const getKey = (model: RuntimeModelOption) =>
    isClaude ? withoutContextSuffix(model.resolvedModel ?? model.id).toLowerCase() : model.id;
  const defaultModel = models.find(({ id }) => id === defaultModelId);
  const defaultName =
    defaultModel && (defaultModel.id !== "default" || defaultModel.resolvedModel)
      ? getName(defaultModel)
      : "CLI 默认";
  const defaultKey = defaultModel ? getKey(defaultModel) : null;
  const defaultChoice: LocalModelChoice = {
    id: null,
    name: defaultName,
    variants: [],
  };
  const groups = new Map([[defaultKey, defaultChoice]]);

  for (const model of models) {
    const key = getKey(model);
    const choice = groups.get(key);
    if (!choice) {
      groups.set(key, { id: model.id, name: getName(model), variants: [model] });
      continue;
    }

    // Prefer the native model ID when the CLI advertises both that ID and aliases.
    if (
      choice.id !== null &&
      !model.resolvedModel &&
      choice.variants.every((m) => m.resolvedModel)
    ) {
      choice.id = model.id;
      choice.name = getName(model);
    }
    choice.variants.push(model);
  }

  return [...groups.values()];
}

const effortLabels = new Map([
  ["off", "关闭"],
  ["enabled", "开启"],
  ["minimal", "极低"],
  ["low", "低"],
  ["medium", "中"],
  ["high", "高"],
  ["xhigh", "更高"],
  ["max", "最高"],
  ["ultra", "Ultra"],
  ["ultracode", "Ultracode"],
  ["adaptive", "自适应"],
]);
const effortOrder = [...effortLabels.keys()];

function isAutomaticAlias(provider: string, effort: string, choices: readonly string[]): boolean {
  // CodeBuddy uses "enabled" for model default when it doesn't expose a switch.
  return (
    effort === "default" ||
    (provider === "codebuddy" &&
      effort === "enabled" &&
      !choices.some((choice) => normalizeEffort(choice) === "off"))
  );
}

function normalizeEffort(effort: string): string {
  if (effort === "none") return "off";
  if (effort === "on") return "enabled";
  return effort;
}

export function resolveLocalReasoningEffort(
  level: string,
  options: RuntimeReasoningOptions | undefined,
  provider: string
): string | null | undefined {
  const choices = options?.reasoningEfforts ?? [];
  if (isAutomaticAlias(provider, level, choices)) return null;
  if (choices.includes(level)) return level;
  const canonical = normalizeEffort(level);
  return choices.find((effort) => normalizeEffort(effort) === canonical);
}

export function getLocalReasoningSelection(
  options: RuntimeReasoningOptions | undefined,
  provider: string,
  savedEffort?: string | null
) {
  const choices = options?.reasoningEfforts ?? [];
  const levels = [
    ...new Set(
      choices.filter((effort) => !isAutomaticAlias(provider, effort, choices)).map(normalizeEffort)
    ),
  ];
  const order = (level: string) => {
    const index = effortOrder.indexOf(level);
    return index === -1 ? effortOrder.length : index;
  };
  levels.sort((a, b) => order(a) - order(b));

  const resolvedEffort = savedEffort && resolveLocalReasoningEffort(savedEffort, options, provider);
  const selectedLevel = resolvedEffort ? normalizeEffort(resolvedEffort) : "";
  const automaticEffort = options?.automaticReasoningEffort
    ? normalizeEffort(options.automaticReasoningEffort)
    : "";
  const automaticDepth =
    levels.includes(automaticEffort) &&
    automaticEffort !== "off" &&
    automaticEffort !== "enabled" &&
    automaticEffort !== "adaptive" &&
    effortLabels.get(automaticEffort);
  const automaticLabel = automaticDepth ? ["自动", automaticDepth].join(" · ") : "自动";

  return {
    levels,
    selectedLevel,
    canAdjust: levels.some((level) => level !== "off"),
    formatLevel: (level: string) => (level ? (effortLabels.get(level) ?? level) : automaticLabel),
  };
}
