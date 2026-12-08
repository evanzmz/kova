"use client";

import {
  AlertCircleIcon,
  BrainIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ImageIcon,
  KeyRoundIcon,
  Loader2Icon,
  PencilIcon,
  PlugZapIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  StarIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactElement, useMemo, useState } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  countConfiguredCompatKeys,
  getCompatProfileTemplate,
  PROVIDER_API_PROTOCOL_OPTIONS,
  resolveModelThinkingMode,
  type ModelProviderItem,
  type ProviderApiProtocol,
} from "@kova/protocol";

const COLLAPSED_MODEL_LIMIT = 6;
/** Mirrors Pi's `SEARCH_FROM = 12` UX threshold for searching large model catalogs. */
const SEARCH_MODELS_THRESHOLD = 12;

function protocolLabel(api: ProviderApiProtocol): string {
  return PROVIDER_API_PROTOCOL_OPTIONS.find((item) => item.value === api)?.label ?? api;
}

interface ProviderCardProps {
  provider: ModelProviderItem;
  canManage?: boolean;
  isTesting: boolean;
  testingModelId?: string | null;
  isBusy: boolean;
  onTest: (provider: ModelProviderItem, modelId?: string) => void;
  onSetDefault: (provider: ModelProviderItem, modelId?: string) => void;
  onEdit: (provider: ModelProviderItem) => void;
  onRequestDelete: (provider: ModelProviderItem) => void;
  onToggleEnabled: (provider: ModelProviderItem, enabled: boolean) => void;
}

export function ProviderCard({
  provider,
  canManage = true,
  isTesting,
  testingModelId,
  isBusy,
  onTest,
  onSetDefault,
  onEdit,
  onRequestDelete,
  onToggleEnabled,
}: ProviderCardProps): ReactElement {
  const isRedacted = Boolean(provider.redacted || !canManage);
  const isPersonal = provider.scope === "user";
  const [expandedModels, setExpandedModels] = useState(false);
  const [modelSearch, setModelSearch] = useState("");

  const compatCount = countConfiguredCompatKeys(provider.compat);
  const headerCount = provider.headers ? Object.keys(provider.headers).length : 0;
  const compatBadgeText = useMemo(() => {
    if (
      provider.compatProfile &&
      provider.compatProfile !== "auto" &&
      provider.compatProfile !== "custom"
    ) {
      return getCompatProfileTemplate(provider.compatProfile).label.split("（")[0];
    }
    if (compatCount > 0) {
      return `compat ×${compatCount}`;
    }
    return null;
  }, [compatCount, provider.compatProfile]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return provider.models;
    return provider.models.filter(
      (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)
    );
  }, [modelSearch, provider.models]);

  const visibleModels = expandedModels
    ? filteredModels
    : filteredModels.slice(0, COLLAPSED_MODEL_LIMIT);
  const hiddenCount = Math.max(0, filteredModels.length - visibleModels.length);

  return (
    <div
      className={cn(
        "rounded-2xl border bg-card p-4 transition-colors",
        provider.isDefault && provider.enabled
          ? "border-foreground/25 shadow-2xs"
          : "border-border/80",
        !provider.enabled && "opacity-75"
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border bg-background">
            <ProductBrandIcon hint={provider.preset || provider.providerKey} className="size-5" />
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold text-foreground">{provider.name}</span>
              <Badge variant={isPersonal ? "info" : "outline"} size="sm">
                {isPersonal ? "个人私有" : "工作区共享"}
              </Badge>
              {provider.isDefault && provider.enabled && (
                <Badge variant="default" size="sm">
                  <StarIcon aria-hidden="true" className="size-2.5 fill-current" />
                  {isPersonal ? "个人默认" : "工作区默认"}
                </Badge>
              )}
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                {provider.providerKey}
              </span>
              <span className="rounded bg-muted/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                {protocolLabel(provider.api)}
              </span>
              {!isRedacted && compatBadgeText && (
                <span className="inline-flex items-center gap-1 rounded bg-violet-500/10 px-1.5 py-0.5 text-[10.5px] text-violet-700 dark:text-violet-300">
                  <SlidersHorizontalIcon aria-hidden="true" className="size-2.5" />
                  {compatBadgeText}
                </span>
              )}
              {!isRedacted && (headerCount > 0 || provider.authHeader) && (
                <span className="rounded bg-sky-500/10 px-1.5 py-0.5 text-[10.5px] text-sky-700 dark:text-sky-300">
                  Header {headerCount + (provider.authHeader ? 1 : 0)}
                </span>
              )}
            </div>

            {isRedacted ? (
              <div className="text-xs text-muted-foreground">
                由工作区管理员统一维护（端点 URL 与 API 密钥已脱敏隐藏）
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="truncate font-mono text-[11px]">{provider.baseUrl}</span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                  <KeyRoundIcon aria-hidden="true" className="size-3 opacity-70" />
                  {provider.apiKeyMasked}
                </span>
              </div>
            )}
          </div>
        </div>

        {canManage && (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={isTesting || isBusy}
              onClick={() => onTest(provider)}
              className="h-7 gap-1 px-2.5 text-xs"
            >
              {isTesting && !testingModelId ? (
                <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
              ) : (
                <PlugZapIcon aria-hidden="true" className="size-3" />
              )}
              测试连接
            </Button>

            {!(provider.isDefault && provider.enabled) && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={isBusy}
                onClick={() => onSetDefault(provider)}
                className="h-7 px-2.5 text-xs"
              >
                设为默认
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`编辑 ${provider.name}`}
              title="编辑配置与兼容参数"
              onClick={() => onEdit(provider)}
              className="size-7 text-muted-foreground hover:text-foreground"
            >
              <PencilIcon aria-hidden="true" className="size-3.5" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`删除 ${provider.name}`}
              title="删除服务商"
              onClick={() => onRequestDelete(provider)}
              className="size-7 text-muted-foreground hover:text-destructive"
            >
              <Trash2Icon aria-hidden="true" className="size-3.5" />
            </Button>

            <div className="ms-1 flex items-center">
              <Switch
                checked={provider.enabled}
                disabled={isBusy}
                aria-label={`启用或停用 ${provider.name}`}
                onCheckedChange={(checked) => onToggleEnabled(provider, checked)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Models Strip */}
      <div className="mt-3 space-y-2 border-t pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">
            可用模型 ({provider.models.length})
          </span>

          {expandedModels && provider.models.length >= SEARCH_MODELS_THRESHOLD && (
            <div className="relative w-48">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder="搜索模型..."
                className="h-6 ps-7 text-[11px]"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {visibleModels.map((model) => {
            const isProviderDefault = provider.defaultModelId === model.id;
            const isGlobalActive = provider.isDefault && provider.enabled && isProviderDefault;
            const hasVision = model.input?.includes("image") ?? false;
            const thinkingMode = resolveModelThinkingMode(model);
            const isTestingThisModel = isTesting && testingModelId === model.id;

            return (
              <div
                key={model.id}
                className={cn(
                  "group inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors",
                  isGlobalActive
                    ? "border-foreground/30 bg-foreground text-background"
                    : isProviderDefault
                      ? "border-border bg-accent text-foreground"
                      : "border-border/70 bg-background text-muted-foreground hover:border-foreground/25 hover:text-foreground"
                )}
              >
                <span className="max-w-52 truncate">{model.id}</span>
                {hasVision && (
                  <span title="支持图片输入">
                    <ImageIcon
                      aria-hidden="true"
                      className={cn(
                        "size-2.5 shrink-0",
                        isGlobalActive ? "text-background/80" : "text-sky-600 dark:text-sky-400"
                      )}
                    />
                  </span>
                )}
                {thinkingMode !== "none" && (
                  <span title={thinkingMode === "toggle" ? "支持思考开关" : "支持多档思考"}>
                    <BrainIcon
                      aria-hidden="true"
                      className={cn(
                        "size-2.5 shrink-0",
                        isGlobalActive
                          ? "text-background/80"
                          : "text-violet-600 dark:text-violet-400"
                      )}
                    />
                  </span>
                )}

                {canManage && (
                  <span className="ms-0.5 inline-flex items-center gap-0.5 border-s border-current/15 ps-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      title={
                        isGlobalActive
                          ? isPersonal
                            ? "当前个人默认模型"
                            : "当前工作区默认模型"
                          : `将 ${model.id} 设为${isPersonal ? "个人" : "工作区"}默认模型`
                      }
                      aria-label={`将 ${model.id} 设为默认模型`}
                      onClick={() => onSetDefault(provider, model.id)}
                      className="rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
                    >
                      <StarIcon
                        aria-hidden="true"
                        className={cn("size-2.5", isGlobalActive && "fill-current")}
                      />
                    </button>
                    <button
                      type="button"
                      disabled={isTesting || isBusy}
                      title={`测试模型 ${model.id}`}
                      aria-label={`测试模型 ${model.id}`}
                      onClick={() => onTest(provider, model.id)}
                      className="rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
                    >
                      {isTestingThisModel ? (
                        <Loader2Icon aria-hidden="true" className="size-2.5 animate-spin" />
                      ) : (
                        <PlugZapIcon aria-hidden="true" className="size-2.5" />
                      )}
                    </button>
                  </span>
                )}
              </div>
            );
          })}

          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setExpandedModels(true)}
              className="inline-flex items-center gap-0.5 rounded-md border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
            >
              <span>+{hiddenCount} 展开全部</span>
              <ChevronDownIcon aria-hidden="true" className="size-3" />
            </button>
          )}

          {expandedModels && provider.models.length > COLLAPSED_MODEL_LIMIT && (
            <button
              type="button"
              onClick={() => {
                setExpandedModels(false);
                setModelSearch("");
              }}
              className="inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              收起
            </button>
          )}
        </div>
      </div>

      {/* Last Test Result */}
      {provider.lastTestStatus && provider.lastTestMessage && (
        <div
          className={cn(
            "mt-2.5 flex items-center gap-1.5 text-[11px]",
            provider.lastTestStatus === "ok"
              ? "text-emerald-700 dark:text-emerald-300"
              : "text-destructive-foreground"
          )}
        >
          {provider.lastTestStatus === "ok" ? (
            <CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0" />
          ) : (
            <AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{provider.lastTestMessage}</span>
        </div>
      )}
    </div>
  );
}
