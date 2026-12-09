"use client";

import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  LaptopIcon,
  Loader2Icon,
  PaperclipIcon,
  PlugIcon,
  PlusIcon,
  SettingsIcon,
  SquareIcon,
} from "lucide-react";
import { Fragment, type ReactElement, useMemo } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { Button } from "@/components/ui/button";
import { ComposerActionGroup, ComposerActions, ComposerSubmit } from "@/components/ui/composer";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "@/components/ui/menu";
import { getLocalReasoningSelection } from "@/lib/local-runtime-models";
import {
  ALL_THINKING_LEVEL_OPTIONS,
  BUILTIN_CONNECTOR_PRESETS,
  getDefaultConnectorIdsForSurface,
  getDefaultWorkspaceConnectorIds,
  getThinkingLevelLabel,
  resolveAvailableThinkingLevels,
  resolveModelThinkingMode,
  type ContextUsageSnapshot,
  type ExecutionSurface,
  type ModelProviderItem,
  type SessionExecutionPreferences,
  type ThinkingLevel,
} from "@kova/protocol";
import type { AgentRuntimeItem } from "@/types/workbench";
import { LocalRuntimeModelPicker } from "./local-runtime-model-picker";

function formatCompactTokens(value: number): string {
  if (value >= 1000) {
    return `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  }
  return String(value);
}

export interface PromptBarInnerToolbarProps {
  surface: ExecutionSurface;
  isBusy: boolean;
  allowSendWhileBusy?: boolean;
  disabled: boolean;
  canAttach: boolean;
  uploadingAttachments: boolean;
  hasReadyAttachments: boolean;
  onTriggerFilePicker: () => void;
  onSubmitWithAttachments: () => void;
  onAbort: () => void;
  providers: ModelProviderItem[];
  prefs?: SessionExecutionPreferences;
  enabledWorkspaceConnectorIds?: string[];
  contextUsage?: ContextUsageSnapshot | null;
  showModelSelector?: boolean;
  localRuntimeLabel?: string | null;
  localRuntimeBrandHint?: string | null;
  localRuntime?: AgentRuntimeItem;
  plusMenuOpen: boolean;
  setPlusMenuOpen: (open: boolean) => void;
  modelMenuOpen: boolean;
  setModelMenuOpen: (open: boolean) => void;
  onSelectModelAndThinking?: (patch: Partial<SessionExecutionPreferences>) => void;
  onToggleConnector: (connectorId: string, enabled: boolean) => void;
  onRunSessionCommand: () => void;
  onOpenSettings: (section: "providers" | "connectors") => void;
}

export function PromptBarInnerToolbar({
  surface,
  isBusy,
  allowSendWhileBusy = false,
  disabled,
  canAttach,
  uploadingAttachments,
  hasReadyAttachments,
  onTriggerFilePicker,
  onSubmitWithAttachments,
  onAbort,
  providers,
  prefs,
  enabledWorkspaceConnectorIds,
  contextUsage,
  showModelSelector = surface !== "room",
  localRuntimeLabel,
  localRuntimeBrandHint,
  localRuntime,
  plusMenuOpen,
  setPlusMenuOpen,
  modelMenuOpen,
  setModelMenuOpen,
  onSelectModelAndThinking,
  onToggleConnector,
  onRunSessionCommand,
  onOpenSettings,
}: PromptBarInnerToolbarProps): ReactElement {
  const isLocalRuntime = Boolean(localRuntimeLabel);
  const hasLocalOptions = Boolean(
    localRuntime &&
    onSelectModelAndThinking &&
    (localRuntime.models?.length ||
      getLocalReasoningSelection(localRuntime.sessionReasoning, localRuntime.provider).canAdjust)
  );

  const enabledProviders = useMemo(
    () => providers.filter((p) => p.enabled && p.models.length > 0),
    [providers]
  );

  const defaultProvider = useMemo(
    () => enabledProviders.find((p) => p.isDefault) ?? enabledProviders[0] ?? null,
    [enabledProviders]
  );

  const effectiveSelection = useMemo(() => {
    if (enabledProviders.length === 0) return null;
    if (prefs?.providerId && prefs?.modelId) {
      const p = enabledProviders.find((item) => item.id === prefs.providerId);
      const m = p?.models.find((item) => item.id === prefs.modelId);
      if (p && m) {
        return { provider: p, model: m, isOverride: true };
      }
    }
    if (!defaultProvider) return null;
    const m =
      defaultProvider.models.find((item) => item.id === defaultProvider.defaultModelId) ??
      defaultProvider.models[0];
    if (!m) return null;
    return { provider: defaultProvider, model: m, isOverride: false };
  }, [enabledProviders, defaultProvider, prefs]);

  const selectedThinkingMode = resolveModelThinkingMode(effectiveSelection?.model);
  const selectedAvailableLevels = useMemo(
    () => resolveAvailableThinkingLevels(effectiveSelection?.model),
    [effectiveSelection]
  );
  const rawThinkingLevel: ThinkingLevel = prefs?.thinkingLevel ?? "medium";
  const effectiveThinkingLevel: ThinkingLevel =
    selectedAvailableLevels.length === 0
      ? "off"
      : selectedAvailableLevels.includes(rawThinkingLevel)
        ? rawThinkingLevel
        : selectedAvailableLevels.includes("medium")
          ? "medium"
          : selectedAvailableLevels.includes("high")
            ? "high"
            : selectedAvailableLevels[0];
  const isThinkingEnabled = effectiveThinkingLevel !== "off";

  const wsConnectorSet = useMemo(
    () => new Set(enabledWorkspaceConnectorIds ?? getDefaultWorkspaceConnectorIds()),
    [enabledWorkspaceConnectorIds]
  );

  const availableConnectors = useMemo(
    () => BUILTIN_CONNECTOR_PRESETS.filter((item) => wsConnectorSet.has(item.id)),
    [wsConnectorSet]
  );

  const activeConnectorIds = useMemo(() => {
    const raw = prefs?.enabledConnectorIds ?? getDefaultConnectorIdsForSurface(surface);
    return new Set(raw.filter((id) => wsConnectorSet.has(id)));
  }, [prefs?.enabledConnectorIds, surface, wsConnectorSet]);

  const defaultProviderModelName = useMemo(() => {
    if (!defaultProvider) return "";
    const defModel =
      defaultProvider.models.find((m) => m.id === defaultProvider.defaultModelId) ??
      defaultProvider.models[0];
    return defModel?.name ?? "";
  }, [defaultProvider]);

  return (
    <ComposerActions className="pt-1">
      <ComposerActionGroup align="start" className="gap-1">
        {!isLocalRuntime && (
          <Menu open={plusMenuOpen} onOpenChange={setPlusMenuOpen}>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="更多操作与连接器"
                  title="连接器与快捷命令"
                  className="size-7 rounded-lg text-muted-foreground hover:text-foreground"
                />
              }
            >
              <PlusIcon aria-hidden="true" className="size-4" />
            </MenuTrigger>

            <MenuPopup side="top" align="start" className="w-56">
              {canAttach && (
                <>
                  <MenuItem closeOnClick onClick={onTriggerFilePicker}>
                    <PaperclipIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    <span>上传图片或文件</span>
                  </MenuItem>
                  <MenuSeparator />
                </>
              )}
              <MenuSub>
                <MenuSubTrigger>
                  <PlugIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  <span>连接器</span>
                  <span className="ms-auto me-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
                    {activeConnectorIds.size}
                  </span>
                </MenuSubTrigger>
                <MenuSubPopup className="w-64">
                  <MenuGroup>
                    <MenuGroupLabel>本会话启用连接器</MenuGroupLabel>
                    {availableConnectors.length === 0 ? (
                      <div className="px-2 py-2 text-xs text-muted-foreground">
                        工作区暂未启用连接器
                      </div>
                    ) : (
                      availableConnectors.map((connector) => (
                        <MenuCheckboxItem
                          key={connector.id}
                          variant="switch"
                          checked={activeConnectorIds.has(connector.id)}
                          onCheckedChange={(checked) => onToggleConnector(connector.id, checked)}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <ProductBrandIcon
                              hint={connector.brandHint}
                              className="size-3.5 shrink-0"
                            />
                            <span className="min-w-0 flex-1 truncate">{connector.name}</span>
                          </span>
                        </MenuCheckboxItem>
                      ))
                    )}
                  </MenuGroup>
                  <MenuSeparator />
                  <MenuItem closeOnClick onClick={() => onOpenSettings("connectors")}>
                    <SettingsIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    管理连接器…
                  </MenuItem>
                </MenuSubPopup>
              </MenuSub>
            </MenuPopup>
          </Menu>
        )}

        {canAttach && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={disabled}
            aria-label="上传附件"
            title="上传图片或文件（支持拖拽与粘贴截图）"
            onClick={onTriggerFilePicker}
            className="size-7 rounded-lg text-muted-foreground hover:text-foreground"
          >
            <PaperclipIcon aria-hidden="true" className="size-3.5" />
          </Button>
        )}

        {(showModelSelector || Boolean(localRuntimeLabel && localRuntime && hasLocalOptions)) &&
          (localRuntimeLabel && localRuntime && hasLocalOptions ? (
            <LocalRuntimeModelPicker
              key={localRuntime.id}
              runtimeLabel={localRuntimeLabel}
              brandHint={localRuntimeBrandHint}
              provider={localRuntime.provider}
              models={localRuntime.models ?? []}
              sessionReasoning={localRuntime.sessionReasoning}
              modelId={prefs?.localModelIds?.[localRuntime.id]}
              defaultModelId={localRuntime.defaultModel}
              reasoningEffort={prefs?.localReasoningEfforts?.[localRuntime.id]}
              onSelect={(modelId, reasoningEffort) =>
                onSelectModelAndThinking?.({
                  localModelIds: { ...prefs?.localModelIds, [localRuntime.id]: modelId },
                  localReasoningEfforts: {
                    ...prefs?.localReasoningEfforts,
                    [localRuntime.id]: reasoningEffort,
                  },
                })
              }
            />
          ) : isLocalRuntime ? (
            <div
              title={`当前由本地 ${localRuntimeLabel} 接管执行`}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground"
            >
              <ProductBrandIcon hint={localRuntimeBrandHint} className="size-3.5" />
              <span className="font-medium text-foreground/90">{localRuntimeLabel}</span>
              <LaptopIcon aria-hidden="true" className="size-3 opacity-70" />
            </div>
          ) : effectiveSelection ? (
            <Menu open={modelMenuOpen} onOpenChange={setModelMenuOpen}>
              <MenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-7 max-w-[260px] gap-1.5 rounded-lg px-2 text-xs font-normal text-muted-foreground hover:text-foreground"
                  />
                }
              >
                <ProductBrandIcon
                  hint={
                    effectiveSelection.provider.preset || effectiveSelection.provider.providerKey
                  }
                  className="size-3.5"
                />
                <span className="truncate font-medium text-foreground">
                  {effectiveSelection.model.name}
                </span>
                {selectedThinkingMode === "toggle" ? (
                  <span className="shrink-0 font-normal text-muted-foreground">
                    {isThinkingEnabled ? "思考开" : "思考关"}
                  </span>
                ) : selectedThinkingMode === "effort" ? (
                  <span className="shrink-0 font-normal text-muted-foreground">
                    {getThinkingLevelLabel(effectiveThinkingLevel)}
                  </span>
                ) : null}
                <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 opacity-65" />
              </MenuTrigger>

              <MenuPopup side="top" align="start" className="w-72">
                {defaultProvider && (
                  <MenuGroup>
                    <MenuItem
                      closeOnClick
                      onClick={() =>
                        onSelectModelAndThinking?.({
                          providerId: null,
                          modelId: null,
                          thinkingLevel: effectiveThinkingLevel,
                        })
                      }
                    >
                      <ProductBrandIcon
                        hint={defaultProvider.preset || defaultProvider.providerKey}
                        className="size-3.5"
                      />
                      <span className="min-w-0 flex-1 truncate">
                        默认（{defaultProviderModelName}）
                      </span>
                      {!effectiveSelection.isOverride && (
                        <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
                      )}
                    </MenuItem>
                  </MenuGroup>
                )}

                {enabledProviders.map((provider) => (
                  <Fragment key={provider.id}>
                    <MenuSeparator />
                    <MenuGroup>
                      <MenuGroupLabel>{provider.name}</MenuGroupLabel>
                      {provider.models.map((model) => {
                        const isSelectedModel =
                          effectiveSelection.provider.id === provider.id &&
                          effectiveSelection.model.id === model.id;
                        const modelThinkingMode = resolveModelThinkingMode(model);
                        const modelAvailableLevels = resolveAvailableThinkingLevels(model);
                        const canDisableThinking = modelAvailableLevels.includes("off");

                        if (modelThinkingMode === "none" || modelAvailableLevels.length === 0) {
                          return (
                            <MenuItem
                              key={`${provider.id}:${model.id}`}
                              closeOnClick
                              onClick={() =>
                                onSelectModelAndThinking?.({
                                  providerId: provider.id,
                                  modelId: model.id,
                                })
                              }
                            >
                              <ProductBrandIcon
                                hint={provider.preset || provider.providerKey}
                                className="size-3.5"
                              />
                              <span className="min-w-0 flex-1 truncate">{model.name}</span>
                              {isSelectedModel && (
                                <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
                              )}
                            </MenuItem>
                          );
                        }

                        if (modelThinkingMode === "toggle") {
                          const toggleOnLevel: ThinkingLevel =
                            modelAvailableLevels.find((lv) => lv !== "off") ?? "medium";
                          if (!canDisableThinking) {
                            return (
                              <MenuItem
                                key={`${provider.id}:${model.id}`}
                                closeOnClick
                                onClick={() =>
                                  onSelectModelAndThinking?.({
                                    providerId: provider.id,
                                    modelId: model.id,
                                    thinkingLevel: toggleOnLevel,
                                  })
                                }
                              >
                                <ProductBrandIcon
                                  hint={provider.preset || provider.providerKey}
                                  className="size-3.5"
                                />
                                <span className="min-w-0 flex-1 truncate">{model.name}</span>
                                <span className="text-[11px] text-muted-foreground">常驻思考</span>
                                {isSelectedModel && (
                                  <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
                                )}
                              </MenuItem>
                            );
                          }
                          return (
                            <MenuSub key={`${provider.id}:${model.id}`}>
                              <MenuSubTrigger>
                                <ProductBrandIcon
                                  hint={provider.preset || provider.providerKey}
                                  className="size-3.5"
                                />
                                <span className="min-w-0 flex-1 truncate">{model.name}</span>
                                <span className="me-1 text-xs text-muted-foreground">
                                  {isSelectedModel ? (isThinkingEnabled ? "思考开" : "思考关") : ""}
                                </span>
                                {isSelectedModel && (
                                  <CheckIcon
                                    aria-hidden="true"
                                    className="me-0.5 size-3.5 shrink-0"
                                  />
                                )}
                              </MenuSubTrigger>
                              <MenuSubPopup className="w-44">
                                <MenuGroup>
                                  <MenuGroupLabel>思考模式</MenuGroupLabel>
                                  <MenuItem
                                    closeOnClick
                                    onClick={() =>
                                      onSelectModelAndThinking?.({
                                        providerId: provider.id,
                                        modelId: model.id,
                                        thinkingLevel: toggleOnLevel,
                                      })
                                    }
                                  >
                                    <span className="min-w-0 flex-1 truncate">开启思考</span>
                                    {isSelectedModel && isThinkingEnabled && (
                                      <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
                                    )}
                                  </MenuItem>
                                  <MenuItem
                                    closeOnClick
                                    onClick={() =>
                                      onSelectModelAndThinking?.({
                                        providerId: provider.id,
                                        modelId: model.id,
                                        thinkingLevel: "off",
                                      })
                                    }
                                  >
                                    <span className="min-w-0 flex-1 truncate">关闭思考</span>
                                    {isSelectedModel && !isThinkingEnabled && (
                                      <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
                                    )}
                                  </MenuItem>
                                </MenuGroup>
                              </MenuSubPopup>
                            </MenuSub>
                          );
                        }

                        const effortOptions = ALL_THINKING_LEVEL_OPTIONS.filter((opt) =>
                          modelAvailableLevels.includes(opt.value)
                        );

                        return (
                          <MenuSub key={`${provider.id}:${model.id}`}>
                            <MenuSubTrigger>
                              <ProductBrandIcon
                                hint={provider.preset || provider.providerKey}
                                className="size-3.5"
                              />
                              <span className="min-w-0 flex-1 truncate">{model.name}</span>
                              <span className="me-1 text-xs text-muted-foreground">
                                {isSelectedModel
                                  ? getThinkingLevelLabel(effectiveThinkingLevel)
                                  : ""}
                              </span>
                              {isSelectedModel && (
                                <CheckIcon
                                  aria-hidden="true"
                                  className="me-0.5 size-3.5 shrink-0"
                                />
                              )}
                            </MenuSubTrigger>
                            <MenuSubPopup className="w-52">
                              <MenuGroup>
                                <MenuGroupLabel>思考强度 · Thinking effort</MenuGroupLabel>
                                {effortOptions.map((opt) => {
                                  const isActiveChoice =
                                    isSelectedModel && effectiveThinkingLevel === opt.value;
                                  return (
                                    <MenuItem
                                      key={opt.value}
                                      closeOnClick
                                      onClick={() =>
                                        onSelectModelAndThinking?.({
                                          providerId: provider.id,
                                          modelId: model.id,
                                          thinkingLevel: opt.value,
                                        })
                                      }
                                    >
                                      <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                                      <span className="text-[11px] text-muted-foreground">
                                        {opt.englishLabel}
                                      </span>
                                      {isActiveChoice && (
                                        <CheckIcon
                                          aria-hidden="true"
                                          className="size-3.5 shrink-0"
                                        />
                                      )}
                                    </MenuItem>
                                  );
                                })}
                              </MenuGroup>
                            </MenuSubPopup>
                          </MenuSub>
                        );
                      })}
                    </MenuGroup>
                  </Fragment>
                ))}

                <MenuSeparator />
                <MenuItem closeOnClick onClick={() => onOpenSettings("providers")}>
                  <SettingsIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  模型服务商设置…
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onOpenSettings("providers")}
              className="h-7 gap-1.5 rounded-lg px-2 text-xs text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
            >
              <SettingsIcon aria-hidden="true" className="size-3.5" />
              <span>配置模型服务商</span>
            </Button>
          ))}
      </ComposerActionGroup>

      <ComposerActionGroup align="end" className="gap-1.5">
        {!isLocalRuntime && contextUsage && typeof contextUsage.tokens === "number" && (
          <button
            type="button"
            onClick={onRunSessionCommand}
            title="点击查看当前 Pi 会话上下文统计（/session）"
            className="hidden rounded-md px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:inline-flex"
          >
            {formatCompactTokens(contextUsage.tokens)}/
            {formatCompactTokens(contextUsage.contextWindow)}
          </button>
        )}

        {isBusy && (
          <Button
            type="button"
            size="icon-sm"
            variant="destructive-outline"
            className="size-7 rounded-full"
            aria-label="停止生成"
            title="停止 AI 回复"
            onClick={onAbort}
          >
            <SquareIcon aria-hidden="true" className="size-3 fill-current" />
          </Button>
        )}

        {(!isBusy || allowSendWhileBusy) &&
          (hasReadyAttachments ? (
            <Button
              type="button"
              size="icon-sm"
              className="size-7 rounded-full"
              aria-label="发送消息与附件"
              disabled={disabled || uploadingAttachments}
              onClick={onSubmitWithAttachments}
            >
              {uploadingAttachments ? (
                <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <ArrowUpIcon aria-hidden="true" className="size-4" />
              )}
            </Button>
          ) : (
            <ComposerSubmit
              disabled={disabled || uploadingAttachments ? true : undefined}
              render={
                <Button
                  size="icon-sm"
                  className="size-7 rounded-full"
                  aria-label="发送消息"
                  disabled={disabled || uploadingAttachments}
                />
              }
            >
              {uploadingAttachments ? (
                <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <ArrowUpIcon aria-hidden="true" className="size-4" />
              )}
            </ComposerSubmit>
          ))}
      </ComposerActionGroup>
    </ComposerActions>
  );
}
