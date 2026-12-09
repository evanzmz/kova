"use client";

import {
  BrainIcon,
  ChevronDownIcon,
  ImageIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  PlugZapIcon,
  SearchIcon,
  StarIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactElement, useMemo, useState } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { resolveModelThinkingMode, type ModelProviderItem } from "@kova/protocol";

const COLLAPSED_MODEL_LIMIT = 6;
const SEARCH_MODELS_THRESHOLD = 12;

function formatEndpointHost(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl);
    const pathname = parsed.pathname.replace(/\/+$/, "");
    return pathname && pathname !== "/" ? `${parsed.host}${pathname}` : parsed.host;
  } catch {
    return baseUrl;
  }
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
        !provider.enabled && "opacity-70"
      )}
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border bg-background">
            <ProductBrandIcon hint={provider.preset || provider.providerKey} className="size-5" />
          </div>

          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-foreground">
                {provider.name}
              </span>
              <Badge variant={isPersonal ? "info" : "outline"} size="sm">
                {isPersonal ? "个人" : "工作区"}
              </Badge>
              {provider.isDefault && provider.enabled && (
                <Badge variant="default" size="sm">
                  <StarIcon aria-hidden="true" className="size-2.5 fill-current" />
                  默认
                </Badge>
              )}
              {provider.lastTestStatus === "error" && (
                <Badge variant="error" size="sm">
                  连接异常
                </Badge>
              )}
            </div>

            {isRedacted ? (
              <p className="truncate text-xs text-muted-foreground">由管理员维护，密钥已隐藏</p>
            ) : (
              <p className="truncate font-mono text-[11px] text-muted-foreground">
                {formatEndpointHost(provider.baseUrl)} · {provider.apiKeyMasked}
              </p>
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
              测试
            </Button>

            <Menu>
              <MenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`${provider.name} 更多操作`}
                    className="size-7 text-muted-foreground hover:text-foreground"
                  />
                }
              >
                <MoreHorizontalIcon aria-hidden="true" className="size-4" />
              </MenuTrigger>
              <MenuPopup align="end" className="w-40">
                {!(provider.isDefault && provider.enabled) && (
                  <MenuItem closeOnClick disabled={isBusy} onClick={() => onSetDefault(provider)}>
                    <StarIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    设为默认
                  </MenuItem>
                )}
                <MenuItem closeOnClick onClick={() => onEdit(provider)}>
                  <PencilIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  编辑配置
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  closeOnClick
                  variant="destructive"
                  onClick={() => onRequestDelete(provider)}
                >
                  <Trash2Icon aria-hidden="true" className="size-3.5" />
                  删除服务商
                </MenuItem>
              </MenuPopup>
            </Menu>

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
      <div className="mt-3 space-y-2 border-t border-border/60 pt-2.5">
        {expandedModels && provider.models.length >= SEARCH_MODELS_THRESHOLD && (
          <div className="relative w-52">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={modelSearch}
              onChange={(e) => setModelSearch(e.target.value)}
              placeholder="筛选模型..."
              className="h-6 ps-7 text-[11px]"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {visibleModels.map((model) => {
            const isProviderDefault = provider.defaultModelId === model.id;
            const isGlobalActive = provider.isDefault && provider.enabled && isProviderDefault;
            const hasVision = model.input?.includes("image") ?? false;
            const thinkingMode = resolveModelThinkingMode(model);
            const isTestingThisModel = isTesting && testingModelId === model.id;

            const chipContent = (
              <>
                {isGlobalActive && (
                  <StarIcon aria-hidden="true" className="size-2.5 fill-current" />
                )}
                <span className="max-w-52 truncate">{model.id}</span>
                {hasVision && (
                  <ImageIcon
                    aria-hidden="true"
                    className={cn(
                      "size-2.5 shrink-0",
                      isGlobalActive ? "text-background/80" : "text-sky-600 dark:text-sky-400"
                    )}
                  />
                )}
                {thinkingMode !== "none" && (
                  <BrainIcon
                    aria-hidden="true"
                    className={cn(
                      "size-2.5 shrink-0",
                      isGlobalActive ? "text-background/80" : "text-violet-600 dark:text-violet-400"
                    )}
                  />
                )}
                {isTestingThisModel && (
                  <Loader2Icon aria-hidden="true" className="size-2.5 shrink-0 animate-spin" />
                )}
              </>
            );

            const chipClass = cn(
              "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors",
              isGlobalActive
                ? "border-foreground/30 bg-foreground text-background"
                : isProviderDefault
                  ? "border-border bg-accent/80 text-foreground"
                  : "border-border/70 bg-background text-muted-foreground hover:border-foreground/25 hover:text-foreground"
            );

            if (!canManage) {
              return (
                <span key={model.id} className={chipClass}>
                  {chipContent}
                </span>
              );
            }

            return (
              <Menu key={model.id}>
                <MenuTrigger
                  render={
                    <button
                      type="button"
                      disabled={isBusy}
                      title="点击设为默认或测试该模型"
                      className={cn(chipClass, "cursor-pointer")}
                    />
                  }
                >
                  {chipContent}
                </MenuTrigger>
                <MenuPopup align="start" className="w-44">
                  <MenuItem
                    closeOnClick
                    disabled={isBusy || isGlobalActive}
                    onClick={() => onSetDefault(provider, model.id)}
                  >
                    <StarIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    {isGlobalActive ? "当前默认模型" : "设为默认模型"}
                  </MenuItem>
                  <MenuItem
                    closeOnClick
                    disabled={isTesting || isBusy}
                    onClick={() => onTest(provider, model.id)}
                  >
                    <PlugZapIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                    测试该模型
                  </MenuItem>
                </MenuPopup>
              </Menu>
            );
          })}

          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setExpandedModels(true)}
              className="inline-flex items-center gap-0.5 rounded-md border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
            >
              <span>+{hiddenCount} 展开</span>
              <ChevronDownIcon aria-hidden="true" className="size-3" />
            </button>
          )}
          {expandedModels && filteredModels.length > COLLAPSED_MODEL_LIMIT && (
            <button
              type="button"
              onClick={() => {
                setExpandedModels(false);
                setModelSearch("");
              }}
              className="rounded-md px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              收起
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
