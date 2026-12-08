"use client";

import {
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  DownloadCloudIcon,
  ImageIcon,
  Loader2Icon,
  PlugZapIcon,
  PlusIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  StarIcon,
  XIcon,
} from "lucide-react";
import { type ReactElement, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  ALL_THINKING_LEVEL_OPTIONS,
  countConfiguredCompatKeys,
  inferModelMetadataFromId,
  PROVIDER_API_PROTOCOL_OPTIONS,
  pruneEmptyCompat,
  resolveAvailableThinkingLevels,
  resolveModelThinkingMode,
  sanitizeThinkingLevelMap,
  THINKING_FORMAT_OPTIONS,
  type ModelDefinitionItem,
  type ModelThinkingMode,
  type ProviderApiProtocol,
  type ProviderCompatConfig,
  type ProviderPresetKey,
  type ThinkingFormat,
  type ThinkingLevel,
  type ThinkingLevelMap,
} from "@kova/protocol";

const THINKING_MODE_OPTIONS: readonly {
  value: ModelThinkingMode;
  label: string;
  shortLabel: string;
}[] = [
  { value: "none", label: "不支持思考", shortLabel: "关闭" },
  { value: "toggle", label: "开关（开/关）", shortLabel: "开关" },
  { value: "effort", label: "多档强度", shortLabel: "强度" },
] as const;

function formatCompactCount(n?: number): string {
  if (!n || n <= 0) return "-";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

interface ProviderModelsPanelProps {
  preset: ProviderPresetKey;
  providerApi: ProviderApiProtocol;
  models: ModelDefinitionItem[];
  defaultModelId: string;
  discovering: boolean;
  discoveredModels: ModelDefinitionItem[] | null;
  discoverInfo: { tone: "ok" | "error"; text: string } | null;
  testingModelId: string | null;
  onChangeModels: (nextModels: ModelDefinitionItem[], nextDefaultId?: string) => void;
  onSelectDefaultModel: (modelId: string) => void;
  onDiscoverModels: () => void;
  onClearDiscovered: () => void;
  onTestSingleModel: (modelId: string) => void;
}

export function ProviderModelsPanel({
  preset,
  providerApi,
  models,
  defaultModelId,
  discovering,
  discoveredModels,
  discoverInfo,
  testingModelId,
  onChangeModels,
  onSelectDefaultModel,
  onDiscoverModels,
  onClearDiscovered,
  onTestSingleModel,
}: ProviderModelsPanelProps): ReactElement {
  const [searchQuery, setSearchQuery] = useState("");
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [selectedDiscoveredIds, setSelectedDiscoveredIds] = useState<Set<string>>(() => new Set());
  const [expandedModelId, setExpandedModelId] = useState<string | null>(null);

  const [newModelId, setNewModelId] = useState("");
  const [newModelName, setNewModelName] = useState("");
  const [newModelThinkingMode, setNewModelThinkingMode] = useState<ModelThinkingMode>(
    preset === "deepseek" ? "effort" : preset === "zai" || preset === "qwen" ? "toggle" : "none"
  );
  const [newModelVision, setNewModelVision] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const existingIds = useMemo(() => new Set(models.map((m) => m.id)), [models]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return models;
    return models.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
  }, [models, searchQuery]);

  const filteredDiscovered = useMemo(() => {
    if (!discoveredModels) return [];
    const q = discoverQuery.trim().toLowerCase();
    if (!q) return discoveredModels;
    return discoveredModels.filter(
      (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)
    );
  }, [discoveredModels, discoverQuery]);

  const protocolOverrideItems = useMemo(
    () => [
      { value: "__inherit__", label: "跟随服务商默认协议" },
      ...PROVIDER_API_PROTOCOL_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
    ],
    []
  );

  const thinkingFormatOverrideItems = useMemo(
    () => [
      { value: "__inherit__", label: "跟随服务商设置" },
      ...THINKING_FORMAT_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
    ],
    []
  );

  const updateModel = (
    modelId: string,
    updater: (prev: ModelDefinitionItem) => ModelDefinitionItem
  ): void => {
    onChangeModels(models.map((m) => (m.id === modelId ? updater(m) : m)));
  };

  const handleToggleThinkingLevel = (model: ModelDefinitionItem, level: ThinkingLevel): void => {
    const currentLevels = new Set(resolveAvailableThinkingLevels(model));
    const currentMap: ThinkingLevelMap = { ...(model.thinkingLevelMap ?? {}) };

    if (currentLevels.has(level)) {
      // Hide this level: for default levels (off/low/medium/high) set null; for opt-in remove or set null
      if (level === "off" || level === "low" || level === "medium" || level === "high") {
        currentMap[level] = null;
      } else {
        delete currentMap[level];
      }
      // If legacy effort model had no explicit map, materialize the remaining defaults cleanly
      if (!model.thinkingLevelMap) {
        for (const lv of currentLevels) {
          if (lv !== level && (lv === "xhigh" || lv === "max" || lv === "minimal")) {
            currentMap[lv] = lv;
          }
        }
      }
    } else {
      // Enable this level
      if (level === "off" || level === "low" || level === "medium" || level === "high") {
        delete currentMap[level];
      } else {
        currentMap[level] = level;
      }
    }

    const cleaned = sanitizeThinkingLevelMap(currentMap);
    updateModel(model.id, (prev) => ({
      ...prev,
      thinkingLevelMap: cleaned,
    }));
  };

  const handlePatchModelCompat = (modelId: string, patch: Partial<ProviderCompatConfig>): void => {
    updateModel(modelId, (prev) => {
      const next = pruneEmptyCompat({ ...(prev.compat ?? {}), ...patch });
      return { ...prev, compat: next };
    });
  };

  const handleAddModelRow = (): void => {
    const id = newModelId.trim();
    if (!id) return;
    if (existingIds.has(id)) {
      setAddError(`模型 ID「${id}」已存在`);
      return;
    }
    const inferred = inferModelMetadataFromId(id, {
      preset,
      name: newModelName.trim() || undefined,
    });
    const nextModel: ModelDefinitionItem = {
      ...inferred,
      reasoning: newModelThinkingMode !== "none",
      thinkingMode: newModelThinkingMode,
      input: newModelVision ? ["text", "image"] : ["text"],
    };
    onChangeModels([...models, nextModel], defaultModelId || nextModel.id);
    setNewModelId("");
    setNewModelName("");
    setNewModelVision(false);
    setAddError(null);
  };

  const handleRemoveModel = (modelId: string): void => {
    if (models.length <= 1) return;
    const nextModels = models.filter((m) => m.id !== modelId);
    const nextDefault = defaultModelId === modelId ? (nextModels[0]?.id ?? "") : defaultModelId;
    if (expandedModelId === modelId) setExpandedModelId(null);
    onChangeModels(nextModels, nextDefault);
  };

  const handleImportDiscovered = (): void => {
    if (!discoveredModels || selectedDiscoveredIds.size === 0) return;
    const toAdd = discoveredModels.filter(
      (m) => selectedDiscoveredIds.has(m.id) && !existingIds.has(m.id)
    );
    if (toAdd.length === 0) return;
    const nextModels = [...models, ...toAdd];
    onChangeModels(nextModels, defaultModelId || nextModels[0]?.id);
    setSelectedDiscoveredIds(new Set());
    onClearDiscovered();
  };

  const handleToggleDiscoveredId = (id: string): void => {
    setSelectedDiscoveredIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-3.5">
      {/* Top Toolbar: Auto-discover + Search */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-foreground">已配置模型 ({models.length})</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={discovering}
            onClick={onDiscoverModels}
            className="h-7 gap-1.5 px-2.5 text-xs"
          >
            {discovering ? (
              <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
            ) : (
              <DownloadCloudIcon aria-hidden="true" className="size-3" />
            )}
            {discovering ? "拉取中..." : "从接口拉取模型"}
          </Button>
        </div>

        {models.length >= 6 && (
          <div className="relative w-full sm:w-52">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="筛选已添加模型..."
              className="h-7 ps-8 text-xs"
            />
          </div>
        )}
      </div>

      {discoverInfo && (
        <div
          className={cn(
            "flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11.5px]",
            discoverInfo.tone === "ok"
              ? "border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-800 dark:text-emerald-200"
              : "border-destructive/30 bg-destructive/10 text-destructive-foreground"
          )}
        >
          <span className="min-w-0 truncate">{discoverInfo.text}</span>
          {discoveredModels && (
            <button
              type="button"
              onClick={onClearDiscovered}
              className="shrink-0 text-[11px] underline opacity-80 hover:opacity-100"
            >
              收起
            </button>
          )}
        </div>
      )}

      {/* Discovered Remote Models Picker */}
      {discoveredModels && discoveredModels.length > 0 && (
        <div className="space-y-2 rounded-xl border border-foreground/20 bg-muted/25 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative min-w-0 flex-1">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={discoverQuery}
                onChange={(e) => setDiscoverQuery(e.target.value)}
                placeholder={`搜索远端发现的 ${discoveredModels.length} 个模型...`}
                className="h-7 ps-8 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  const selectable = filteredDiscovered
                    .filter((m) => !existingIds.has(m.id))
                    .slice(0, 30)
                    .map((m) => m.id);
                  setSelectedDiscoveredIds(new Set(selectable));
                }}
                className="h-7 px-2 text-[11px]"
              >
                选中前 30 个
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={selectedDiscoveredIds.size === 0}
                onClick={handleImportDiscovered}
                className="h-7 px-2.5 text-xs"
              >
                导入已选 ({selectedDiscoveredIds.size})
              </Button>
            </div>
          </div>

          <div className="max-h-48 space-y-1 overflow-y-auto pe-1">
            {filteredDiscovered.slice(0, 120).map((item) => {
              const alreadyAdded = existingIds.has(item.id);
              const checked = selectedDiscoveredIds.has(item.id);
              const hasVision = item.input?.includes("image");
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={alreadyAdded}
                  onClick={() => handleToggleDiscoveredId(item.id)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors",
                    alreadyAdded
                      ? "cursor-default border-transparent bg-muted/40 opacity-60"
                      : checked
                        ? "border-foreground/40 bg-background"
                        : "border-border/60 bg-background/60 hover:bg-background"
                  )}
                >
                  <span
                    className={cn(
                      "flex size-4 shrink-0 items-center justify-center rounded border",
                      alreadyAdded || checked
                        ? "border-foreground bg-foreground text-background"
                        : "border-input bg-background"
                    )}
                  >
                    {(alreadyAdded || checked) && (
                      <CheckIcon aria-hidden="true" className="size-2.5" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{item.id}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    {hasVision && (
                      <Badge variant="outline" size="sm" className="gap-0.5 text-[10px]">
                        <ImageIcon aria-hidden="true" className="size-2.5" />
                        视觉
                      </Badge>
                    )}
                    {item.reasoning && (
                      <Badge variant="outline" size="sm" className="gap-0.5 text-[10px]">
                        <BrainIcon aria-hidden="true" className="size-2.5" />
                        思考
                      </Badge>
                    )}
                    {alreadyAdded && (
                      <span className="text-[10.5px] text-muted-foreground">已添加</span>
                    )}
                  </div>
                </button>
              );
            })}
            {filteredDiscovered.length > 120 && (
              <p className="py-1 text-center text-[11px] text-muted-foreground">
                仅显示前 120 项，请输入关键字缩小范围
              </p>
            )}
          </div>
        </div>
      )}

      {/* Configured Models List */}
      <div className="space-y-1.5">
        {filteredModels.map((model) => {
          const isDef = defaultModelId === model.id;
          const mode = resolveModelThinkingMode(model);
          const hasVision = model.input?.includes("image") ?? false;
          const modelCompatCount = countConfiguredCompatKeys(model.compat);
          const isExpanded = expandedModelId === model.id;
          const effectiveApi = model.api ?? providerApi;
          const availableLevels = resolveAvailableThinkingLevels(model);
          const isTestingThis = testingModelId === model.id;

          return (
            <div
              key={model.id}
              className={cn(
                "rounded-xl border transition-colors",
                isDef
                  ? "border-foreground/30 bg-background shadow-2xs"
                  : "border-border/80 bg-background/70"
              )}
            >
              {/* Compact Row Header */}
              <div className="flex items-center gap-2 px-2.5 py-2">
                <button
                  type="button"
                  title={isDef ? "当前服务商默认模型" : "设为该服务商默认模型"}
                  aria-label={`将 ${model.id} 设为默认模型`}
                  onClick={() => onSelectDefaultModel(model.id)}
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-md transition-colors",
                    isDef
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <StarIcon aria-hidden="true" className={cn("size-3", isDef && "fill-current")} />
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-mono text-xs font-medium text-foreground">
                      {model.id}
                    </span>
                    {model.name && model.name !== model.id && (
                      <span className="truncate text-[11px] text-muted-foreground">
                        ({model.name})
                      </span>
                    )}
                    {model.api && model.api !== providerApi && (
                      <Badge variant="info" size="sm">
                        {model.api}
                      </Badge>
                    )}
                    {modelCompatCount > 0 && (
                      <Badge variant="secondary" size="sm">
                        compat ×{modelCompatCount}
                      </Badge>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10.5px] text-muted-foreground">
                    <span className="tabular-nums">
                      上下文 {formatCompactCount(model.contextWindow)} / 输出{" "}
                      {formatCompactCount(model.maxTokens)}
                    </span>
                    {hasVision && (
                      <span className="inline-flex items-center gap-0.5 text-sky-700 dark:text-sky-300">
                        <ImageIcon aria-hidden="true" className="size-2.5" />
                        视觉
                      </span>
                    )}
                    {mode !== "none" && (
                      <span className="inline-flex items-center gap-0.5 text-violet-700 dark:text-violet-300">
                        <BrainIcon aria-hidden="true" className="size-2.5" />
                        {mode === "toggle" ? "思考开关" : `思考档位 (${availableLevels.join("/")})`}
                      </span>
                    )}
                  </div>
                </div>

                {/* Quick Action Icons */}
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={Boolean(testingModelId)}
                    title={`测试模型 ${model.id}`}
                    aria-label={`测试模型 ${model.id}`}
                    onClick={() => onTestSingleModel(model.id)}
                    className="size-7 text-muted-foreground hover:text-foreground"
                  >
                    {isTestingThis ? (
                      <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                    ) : (
                      <PlugZapIcon aria-hidden="true" className="size-3.5" />
                    )}
                  </Button>

                  <Button
                    type="button"
                    variant={isExpanded ? "secondary" : "ghost"}
                    size="icon-xs"
                    title="编辑模型参数、视觉与单模型兼容"
                    aria-label={`编辑模型 ${model.id}`}
                    onClick={() => setExpandedModelId(isExpanded ? null : model.id)}
                    className="size-7"
                  >
                    <SlidersHorizontalIcon aria-hidden="true" className="size-3.5" />
                  </Button>

                  {models.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`移除模型 ${model.id}`}
                      onClick={() => handleRemoveModel(model.id)}
                      className="size-7 text-muted-foreground hover:text-destructive"
                    >
                      <XIcon aria-hidden="true" className="size-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Expanded Inline Model Config Editor */}
              {isExpanded && (
                <div className="space-y-3 border-t bg-muted/20 px-3 py-3 text-xs">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        显示名称
                      </label>
                      <Input
                        value={model.name}
                        onChange={(e) =>
                          updateModel(model.id, (prev) => ({ ...prev, name: e.target.value }))
                        }
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        上下文窗口 (contextWindow)
                      </label>
                      <Input
                        type="number"
                        min={1024}
                        step={1024}
                        value={model.contextWindow ?? 128_000}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (Number.isFinite(val) && val > 0) {
                            updateModel(model.id, (prev) => ({ ...prev, contextWindow: val }));
                          }
                        }}
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        最大输出 (maxTokens)
                      </label>
                      <Input
                        type="number"
                        min={256}
                        step={256}
                        value={model.maxTokens ?? 8_192}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (Number.isFinite(val) && val > 0) {
                            updateModel(model.id, (prev) => ({ ...prev, maxTokens: val }));
                          }
                        }}
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                  </div>

                  {/* Vision + Protocol Override */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="flex items-center justify-between gap-2 rounded-lg border bg-background px-3 py-2">
                      <span className="flex items-center gap-1.5 text-xs text-foreground">
                        <ImageIcon aria-hidden="true" className="size-3.5 text-sky-600" />
                        <span>支持图片/视觉输入 (input: image)</span>
                      </span>
                      <Switch
                        checked={hasVision}
                        onCheckedChange={(checked) =>
                          updateModel(model.id, (prev) => ({
                            ...prev,
                            input: checked ? ["text", "image"] : ["text"],
                          }))
                        }
                      />
                    </label>

                    <div className="flex items-center gap-2">
                      <Select
                        items={protocolOverrideItems}
                        value={model.api ?? "__inherit__"}
                        onValueChange={(val) =>
                          updateModel(model.id, (prev) => ({
                            ...prev,
                            api:
                              !val || val === "__inherit__"
                                ? undefined
                                : (val as ProviderApiProtocol),
                          }))
                        }
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="跟随服务商协议" />
                        </SelectTrigger>
                        <SelectPopup>
                          {protocolOverrideItems.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  </div>

                  {/* Thinking Mode + Fine-Grained Pi thinkingLevelMap */}
                  <div className="space-y-2 rounded-lg border bg-background p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11.5px] font-medium text-foreground">
                        思考能力与档位映射 (thinkingLevelMap)
                      </span>
                      <div
                        role="group"
                        aria-label={`${model.id} 思考模式`}
                        className="inline-flex items-center rounded-md border bg-muted/50 p-0.5"
                      >
                        {THINKING_MODE_OPTIONS.map((opt) => {
                          const active = mode === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() =>
                                updateModel(model.id, (prev) => ({
                                  ...prev,
                                  thinkingMode: opt.value,
                                  reasoning: opt.value !== "none",
                                  ...(opt.value === "none" ? { thinkingLevelMap: undefined } : {}),
                                }))
                              }
                              className={cn(
                                "rounded px-2 py-0.5 text-[10.5px] transition-colors",
                                active
                                  ? "bg-background font-medium text-foreground shadow-2xs"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {opt.shortLabel}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {mode !== "none" && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-muted-foreground">
                          点击切换该模型在聊天栏暴露的思考档位（取消「关闭」即设置{" "}
                          <code className="font-mono">off: null</code>，适用于始终开启思考的模型）：
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {ALL_THINKING_LEVEL_OPTIONS.map((opt) => {
                            const enabled = availableLevels.includes(opt.value);
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => handleToggleThinkingLevel(model, opt.value)}
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors",
                                  enabled
                                    ? "border-violet-500/40 bg-violet-500/10 font-medium text-violet-800 dark:text-violet-200"
                                    : "border-border/70 bg-muted/30 text-muted-foreground line-through opacity-70 hover:opacity-100"
                                )}
                              >
                                <span>{opt.label}</span>
                                <span className="font-mono text-[10px] opacity-75">
                                  {opt.value}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Per-model Quick Compat Overrides */}
                  <div className="space-y-2 rounded-lg border bg-background p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11.5px] font-medium text-foreground">
                        单模型兼容覆写（仅当该模型与服务商全局配置不同时设置）
                      </span>
                      {modelCompatCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            updateModel(model.id, (prev) => ({ ...prev, compat: undefined }))
                          }
                          className="text-[11px] text-muted-foreground underline hover:text-foreground"
                        >
                          清除覆写
                        </button>
                      )}
                    </div>

                    {effectiveApi === "openai-completions" && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Select
                          items={thinkingFormatOverrideItems}
                          value={model.compat?.thinkingFormat ?? "__inherit__"}
                          onValueChange={(val) =>
                            handlePatchModelCompat(model.id, {
                              thinkingFormat:
                                !val || val === "__inherit__" ? undefined : (val as ThinkingFormat),
                            })
                          }
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue placeholder="thinkingFormat：跟随服务商" />
                          </SelectTrigger>
                          <SelectPopup>
                            {thinkingFormatOverrideItems.map((item) => (
                              <SelectItem key={item.value} value={item.value}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>

                        <label className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px]">
                          <span className="font-mono">requiresReasoningContent</span>
                          <Switch
                            checked={Boolean(
                              model.compat?.requiresReasoningContentOnAssistantMessages
                            )}
                            onCheckedChange={(checked) =>
                              handlePatchModelCompat(model.id, {
                                requiresReasoningContentOnAssistantMessages: checked
                                  ? true
                                  : undefined,
                              })
                            }
                          />
                        </label>

                        <label className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px]">
                          <span className="font-mono">cacheControlFormat: anthropic</span>
                          <Switch
                            checked={model.compat?.cacheControlFormat === "anthropic"}
                            onCheckedChange={(checked) =>
                              handlePatchModelCompat(model.id, {
                                cacheControlFormat: checked ? "anthropic" : undefined,
                              })
                            }
                          />
                        </label>

                        <label className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px]">
                          <span className="font-mono">supportsTemperature: false</span>
                          <Switch
                            checked={model.compat?.supportsTemperature === false}
                            onCheckedChange={(checked) =>
                              handlePatchModelCompat(model.id, {
                                supportsTemperature: checked ? false : undefined,
                              })
                            }
                          />
                        </label>
                      </div>
                    )}

                    {effectiveApi === "anthropic-messages" && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px]">
                          <span className="font-mono">forceAdaptiveThinking</span>
                          <Switch
                            checked={Boolean(model.compat?.forceAdaptiveThinking)}
                            onCheckedChange={(checked) =>
                              handlePatchModelCompat(model.id, {
                                forceAdaptiveThinking: checked ? true : undefined,
                              })
                            }
                          />
                        </label>
                        <label className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px]">
                          <span className="font-mono">禁用工具 cache_control</span>
                          <Switch
                            checked={model.compat?.supportsCacheControlOnTools === false}
                            onCheckedChange={(checked) =>
                              handlePatchModelCompat(model.id, {
                                supportsCacheControlOnTools: checked ? false : undefined,
                              })
                            }
                          />
                        </label>
                      </div>
                    )}

                    {(effectiveApi === "openai-responses" ||
                      effectiveApi === "google-generative-ai") && (
                      <label className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px]">
                        <span className="font-mono">supportsTemperature: false</span>
                        <Switch
                          checked={model.compat?.supportsTemperature === false}
                          onCheckedChange={(checked) =>
                            handlePatchModelCompat(model.id, {
                              supportsTemperature: checked ? false : undefined,
                            })
                          }
                        />
                      </label>
                    )}
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setExpandedModelId(null)}
                      className="h-6 gap-1 text-[11px]"
                    >
                      <ChevronDownIcon aria-hidden="true" className="size-3 rotate-180" />
                      收起详情
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Quick-Add Manual Model Row */}
      <div className="space-y-1.5 rounded-xl border border-dashed bg-muted/15 p-2.5">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={newModelId}
            onChange={(e) => {
              const val = e.target.value;
              setNewModelId(val);
              setAddError(null);
              if (val.trim()) {
                const inferred = inferModelMetadataFromId(val, { preset });
                setNewModelThinkingMode(resolveModelThinkingMode(inferred));
                setNewModelVision(Boolean(inferred.input?.includes("image")));
              }
            }}
            placeholder="手动添加模型 ID，如 deepseek-reasoner / qwen3-coder-plus"
            className="h-8 flex-1 font-mono text-xs"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddModelRow();
              }
            }}
          />
          <Input
            value={newModelName}
            onChange={(e) => setNewModelName(e.target.value)}
            placeholder="显示名（可选）"
            className="h-8 text-xs sm:w-28"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddModelRow();
              }
            }}
          />
          <Select
            items={THINKING_MODE_OPTIONS.map((o) => ({ label: o.label, value: o.value }))}
            value={newModelThinkingMode}
            onValueChange={(value) => {
              if (value === "none" || value === "toggle" || value === "effort") {
                setNewModelThinkingMode(value);
              }
            }}
          >
            <SelectTrigger className="h-8 text-xs sm:w-32">
              <SelectValue placeholder="思考模式" />
            </SelectTrigger>
            <SelectPopup>
              {THINKING_MODE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Button
            type="button"
            variant={newModelVision ? "secondary" : "outline"}
            size="sm"
            title="是否支持图片输入"
            onClick={() => setNewModelVision((v) => !v)}
            className="h-8 shrink-0 gap-1 px-2.5 text-xs"
          >
            <ImageIcon aria-hidden="true" className="size-3.5" />
            视觉
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleAddModelRow}
            disabled={!newModelId.trim()}
            className="h-8 shrink-0"
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
            添加
          </Button>
        </div>
        {addError && <p className="text-[11px] text-destructive-foreground">{addError}</p>}
      </div>
    </div>
  );
}
