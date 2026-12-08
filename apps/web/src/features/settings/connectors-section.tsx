"use client";

import { CheckCircle2Icon, LockIcon, PlugIcon, SparklesIcon } from "lucide-react";
import { type ReactElement, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { cn } from "@/lib/utils";
import { BUILTIN_CONNECTOR_PRESETS } from "@kova/protocol";

interface ConnectorsSectionProps {
  workspaceId: string;
  enabledConnectorIds: string[];
  canManage?: boolean;
  onToggleConnector: (
    workspaceId: string,
    connectorId: string,
    enabled: boolean
  ) => Promise<{ ok: boolean; error?: string }> | void;
}

export function ConnectorsSection({
  workspaceId,
  enabledConnectorIds,
  canManage = true,
  onToggleConnector,
}: ConnectorsSectionProps): ReactElement {
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const effectiveSet = new Set(enabledConnectorIds);

  const handleToggle = async (connectorId: string, checked: boolean): Promise<void> => {
    if (!canManage) return;
    setErrorMsg(null);
    const result = await onToggleConnector(workspaceId, connectorId, checked);
    if (result && !result.ok) {
      setErrorMsg(result.error ?? "更新连接器状态失败");
    }
  };

  const builtinPresets = BUILTIN_CONNECTOR_PRESETS.filter((item) => item.kind === "builtin");
  const mcpPresets = BUILTIN_CONNECTOR_PRESETS.filter((item) => item.kind === "mcp-preset");

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-lg font-semibold text-foreground">外部连接器</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          管理工作区可用的内置工具能力与预置连接器。开启后，可在各对话输入框左下角的「+ →
          连接器」中按当前会话单独开关。
        </p>
      </div>

      {!canManage && (
        <div className="flex items-center gap-2 rounded-xl border border-dashed bg-muted/20 px-3.5 py-2.5 text-xs text-muted-foreground">
          <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span>当前身份仅可查看已启用的工作区连接器；如需修改全局开关请联系管理员或所有者。</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          {errorMsg}
        </div>
      )}

      {/* Built-in Connectors */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <SparklesIcon aria-hidden="true" className="size-3.5" />
          <span>内置能力连接器</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] tabular-nums">
            {builtinPresets.filter((item) => effectiveSet.has(item.id)).length}/
            {builtinPresets.length}
          </span>
        </div>

        <div className="space-y-2.5">
          {builtinPresets.map((item) => {
            const enabled = effectiveSet.has(item.id);
            return (
              <div
                key={item.id}
                className={cn(
                  "flex items-center justify-between gap-4 rounded-2xl border bg-card p-4 transition-colors",
                  enabled ? "border-border" : "border-border/60 opacity-75"
                )}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border bg-background">
                    <ProductBrandIcon hint={item.brandHint} className="size-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{item.name}</span>
                      <Badge variant="outline" size="sm">
                        {item.badgeText}
                      </Badge>
                      {enabled && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2Icon aria-hidden="true" className="size-3" />
                          已在工作区开启
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                </div>

                <Switch
                  checked={enabled}
                  disabled={!canManage}
                  aria-label={`启用或停用 ${item.name}`}
                  onCheckedChange={(checked) => void handleToggle(item.id, checked)}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Preset External MCP Connectors */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <PlugIcon aria-hidden="true" className="size-3.5" />
            <span>外部连接器预设（MCP）</span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            本期提供预置开关，自定义 HTTP / Stdio 凭据接入将于后续补齐
          </span>
        </div>

        <div className="space-y-2.5">
          {mcpPresets.map((item) => {
            const enabled = effectiveSet.has(item.id);
            return (
              <div
                key={item.id}
                className={cn(
                  "flex items-center justify-between gap-4 rounded-2xl border bg-card/70 p-4 transition-colors",
                  enabled ? "border-border" : "border-border/60 opacity-80"
                )}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border bg-background">
                    <ProductBrandIcon hint={item.brandHint} className="size-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">{item.name}</span>
                      <Badge variant="outline" size="sm">
                        {item.badgeText}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                </div>

                <Switch
                  checked={enabled}
                  disabled={!canManage}
                  aria-label={`启用或停用 ${item.name}`}
                  onCheckedChange={(checked) => void handleToggle(item.id, checked)}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
