"use client";

import { CheckIcon, ChevronDownIcon, RotateCcwIcon, ZapIcon } from "lucide-react";
import { useState } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import {
  getLocalModelReasoningEfforts,
  getLocalReasoningLevel,
  getLocalRuntimeModelName,
  groupLocalRuntimeModels,
  resolveClaudeModelId,
  resolveLocalReasoningEffort,
} from "@/lib/local-runtime-models";
import { cn } from "@/lib/utils";
import {
  ALL_THINKING_LEVEL_OPTIONS,
  isGlmModelWithThreeEffortLevels,
  type RuntimeModelOption,
  type RuntimeProvider,
} from "@kova/protocol";

const glmEffortLabels = new Map([
  ["low", "低"],
  ["high", "高"],
  ["max", "最高"],
]);

interface LocalRuntimeModelPickerProps {
  runtimeLabel: string;
  brandHint?: string | null;
  provider: RuntimeProvider;
  models: RuntimeModelOption[];
  modelId?: string | null;
  defaultModelId?: string;
  reasoningEffort?: string | null;
  onSelect: (modelId: string | null, reasoningEffort: string | null) => void;
}

function effortLabel(effort: string): string {
  if (effort === "") return "自动";
  if (effort === "ultra") return "Ultra";
  if (effort === "ultracode") return "Ultracode";
  return ALL_THINKING_LEVEL_OPTIONS.find((option) => option.value === effort)?.label ?? effort;
}

export function LocalRuntimeModelPicker({
  runtimeLabel,
  brandHint,
  provider,
  models,
  modelId,
  defaultModelId,
  reasoningEffort,
  onSelect,
}: LocalRuntimeModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [manualModelId, setManualModelId] = useState<string | null>(null);
  const isClaude = provider === "claude";
  const useCodexCatalog = provider === "codex";
  const allowManualModelId = !isClaude && (!useCodexCatalog || models.length === 0);
  const hasDefaultAlias = defaultModelId === "default";
  const selectedModelId = isClaude ? resolveClaudeModelId(modelId, models) : modelId;
  const explicitModelId =
    hasDefaultAlias && selectedModelId === "default" ? null : (selectedModelId ?? null);
  const defaultModel = models.find((model) => model.id === defaultModelId);
  const effectiveModel = explicitModelId
    ? models.find((model) => model.id === explicitModelId)
    : defaultModel;
  const choices = groupLocalRuntimeModels(models, defaultModelId);
  const modelName = explicitModelId
    ? getLocalRuntimeModelName(effectiveModel ?? { name: explicitModelId })
    : choices[0].name;
  const effortLevels = [
    ...new Set(getLocalModelReasoningEfforts(effectiveModel).map(getLocalReasoningLevel)),
  ];
  const nativeEffort =
    reasoningEffort && resolveLocalReasoningEffort(reasoningEffort, effectiveModel);
  const selectedLevel =
    reasoningEffort && (useCodexCatalog || isClaude ? nativeEffort : nativeEffort !== null)
      ? getLocalReasoningLevel(reasoningEffort)
      : "";
  const usesGlmEffortLabels = isGlmModelWithThreeEffortLevels(effectiveModel);
  const formatLevel = (level: string) =>
    (usesGlmEffortLabels ? glmEffortLabels.get(level) : undefined) ?? effortLabel(level);
  const automaticLevel = effectiveModel?.automaticReasoningEffort
    ? getLocalReasoningLevel(effectiveModel.automaticReasoningEffort)
    : undefined;
  const automaticLabel =
    automaticLevel && effortLevels.includes(automaticLevel)
      ? `自动 · ${formatLevel(automaticLevel)}`
      : "自动";
  const formatEffort = (level: string) => (level ? formatLevel(level) : automaticLabel);
  const canAdjustEffort = effortLevels.length > 0 || Boolean(selectedLevel);
  const modelLabel = (
    <>
      <ProductBrandIcon hint={brandHint} className="size-3.5 shrink-0" />
      <span className="truncate">{modelName}</span>
    </>
  );

  const chooseModel = (id: string | null) => {
    const selectedId = hasDefaultAlias && id === "default" ? null : id;
    const nextModel = selectedId ? models.find((model) => model.id === selectedId) : defaultModel;
    const nextLevel = selectedLevel && resolveLocalReasoningEffort(selectedLevel, nextModel);
    onSelect(selectedId, nextLevel ? selectedLevel : null);
    if (!getLocalModelReasoningEfforts(nextModel).length) setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) setManualModelId(null);
        setOpen(nextOpen);
      }}
    >
      <PopoverTrigger
        openOnHover={isClaude}
        delay={120}
        closeDelay={180}
        render={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-7 max-w-56 min-w-0 gap-1.5 rounded-full bg-muted/70 px-2 text-xs"
            aria-label={`${runtimeLabel} 模型：${modelName}${canAdjustEffort ? `，思考强度：${formatEffort(selectedLevel)}` : ""}`}
          />
        }
      >
        {modelLabel}
        {canAdjustEffort && (
          <span className="shrink-0 font-normal text-muted-foreground">
            {formatEffort(selectedLevel)}
          </span>
        )}
        <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="start"
        className="w-60 rounded-xl [&_[data-slot=popover-viewport]]:p-0 [&_[data-slot=popover-viewport]]:[--viewport-inline-padding:0px]"
      >
        <PopoverTitle className="px-4 pt-3 pb-2 text-xs font-medium text-muted-foreground">
          {runtimeLabel}
        </PopoverTitle>
        <ScrollArea
          className="h-auto w-full [&_[data-slot=scroll-area-viewport]]:max-h-[min(14rem,40dvh)]"
          overscrollContain
        >
          <div className="space-y-0.5 px-2 pt-0.5 pb-2" role="group" aria-label="模型">
            {choices.map(({ id, name, variants }) => {
              const selected = explicitModelId
                ? variants.some((model) => model.id === explicitModelId)
                : id === null;
              return (
                <Button
                  key={id ?? ""}
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={selected}
                  className={cn(
                    "w-full justify-start gap-2 px-2 font-normal",
                    selected && "bg-muted"
                  )}
                  onClick={() => chooseModel(id)}
                >
                  <span className="min-w-0 flex-1 truncate text-left">{name}</span>
                  {id === null && name !== "默认模型" && (
                    <span className="shrink-0 text-xs text-muted-foreground">默认</span>
                  )}
                  {selected && <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />}
                </Button>
              );
            })}
          </div>
        </ScrollArea>
        {canAdjustEffort && (
          <div className="border-t border-border/60 px-3 pt-2 pb-3">
            <LocalReasoningSlider
              key={explicitModelId ?? "default"}
              effortLevels={effortLevels}
              selectedLevel={selectedLevel}
              formatEffort={formatEffort}
              onSelect={(level) => onSelect(explicitModelId, level)}
            />
          </div>
        )}
        {allowManualModelId && (
          <div className="border-t border-border/60 p-2">
            {manualModelId === null ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="w-full justify-start px-2 font-normal text-muted-foreground"
                onClick={() => setManualModelId(explicitModelId ?? "")}
              >
                手动输入模型 ID
              </Button>
            ) : (
              <form
                className="flex items-center gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const id = manualModelId.trim();
                  if (!id) return;
                  const known = models.find((model) => model.id.toLowerCase() === id.toLowerCase());
                  chooseModel(known?.id ?? id);
                }}
              >
                <Input
                  size="sm"
                  type="text"
                  aria-label="模型 ID"
                  className="min-w-0"
                  autoFocus
                  autoComplete="off"
                  maxLength={200}
                  placeholder="模型 ID"
                  value={manualModelId}
                  onChange={(event) => setManualModelId(event.target.value)}
                />
                <Button type="submit" size="xs" disabled={!manualModelId.trim()}>
                  应用
                </Button>
              </form>
            )}
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}

function LocalReasoningSlider({
  effortLevels,
  selectedLevel,
  formatEffort,
  onSelect,
}: {
  effortLevels: string[];
  selectedLevel: string;
  formatEffort: (level: string) => string;
  onSelect: (level: string | null) => void;
}) {
  const [draftStep, setDraftStep] = useState<number | null>(null);
  const levels = ["", ...effortLevels];
  const selectedStep = levels.indexOf(selectedLevel);
  const step = draftStep ?? Math.max(0, selectedStep);
  const label = formatEffort(draftStep === null ? selectedLevel : (levels[step] ?? ""));

  return (
    <div role="group" aria-label="思考强度">
      <div className="mb-1.5 flex items-center gap-1.5 text-xs">
        <ZapIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="flex-1 text-muted-foreground">思考强度</span>
        <span className="font-semibold text-info-foreground">{label}</span>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          title="恢复自动"
          aria-label="恢复自动思考强度"
          disabled={!selectedLevel}
          className="text-muted-foreground"
          onClick={() => {
            setDraftStep(null);
            onSelect(null);
          }}
        >
          <RotateCcwIcon aria-hidden="true" className="size-3.5" />
        </Button>
      </div>
      {effortLevels.length > 0 && (
        <div className="relative">
          <Slider
            min={0}
            max={levels.length - 1}
            step={1}
            largeStep={1}
            value={step}
            getAriaLabel={() => "思考强度"}
            getAriaValueText={(_, value) => formatEffort(levels[value] ?? "")}
            onValueChange={(value) => {
              if (typeof value === "number") setDraftStep(value);
            }}
            onValueCommitted={(value) => {
              if (typeof value !== "number") return;
              onSelect(levels[value] || null);
              setDraftStep(null);
            }}
            className="[&_[data-slot=slider-control]]:min-w-0 [&_[data-slot=slider-control]]:cursor-pointer [&_[data-slot=slider-indicator]]:ms-0 [&_[data-slot=slider-indicator]]:bg-info [&_[data-slot=slider-thumb]]:size-6.5 [&_[data-slot=slider-thumb]]:border-border [&_[data-slot=slider-thumb]]:bg-background [&_[data-slot=slider-thumb]]:shadow-sm [&_[data-slot=slider-track]]:h-6 [&_[data-slot=slider-track]]:before:inset-x-0 [&_[data-slot=slider-track]]:before:bg-muted-foreground/20"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-2.75 inset-y-0 flex items-center justify-between"
          >
            {levels.map((level, index) => (
              <span
                key={level}
                className={cn(
                  "size-1 rounded-full",
                  index < step ? "bg-white/60" : "bg-muted-foreground/50",
                  index === step && "invisible"
                )}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
