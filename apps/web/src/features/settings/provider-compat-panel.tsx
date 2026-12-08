"use client";

import {
  CheckIcon,
  ChevronDownIcon,
  Code2Icon,
  CopyIcon,
  PlusIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactElement, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  buildPiModelsJsonProviderEntry,
  COMPAT_PROFILE_PRESETS,
  countConfiguredCompatKeys,
  detectOpenAICompletionsCompat,
  pruneEmptyCompat,
  THINKING_FORMAT_OPTIONS,
  THINKING_TOKEN_BUDGET_FIELD_OPTIONS,
  type CompatProfileKey,
  type MaxTokensField,
  type ModelDefinitionItem,
  type PromptCacheKeyMode,
  type ProviderApiProtocol,
  type ProviderCompatConfig,
  type SupportsTemperatureOption,
  type ThinkingFormat,
  type ThinkingTokenBudgetField,
} from "@kova/protocol";

export interface HeaderPairRow {
  id: string;
  key: string;
  value: string;
}

const KNOWN_VISUAL_COMPAT_KEYS = new Set([
  "supportsStore",
  "supportsDeveloperRole",
  "supportsReasoningEffort",
  "supportsUsageInStreaming",
  "supportsFinishReason",
  "maxTokensField",
  "requiresToolResultName",
  "requiresAssistantAfterToolResult",
  "requiresNonNullAssistantContent",
  "requiresToolsWithToolHistory",
  "requiresThinkingAsText",
  "requiresReasoningContentOnAssistantMessages",
  "thinkingFormat",
  "thinkingTokenBudgetField",
  "zaiToolStream",
  "supportsStrictMode",
  "supportsMidConvoSystemMessages",
  "cacheControlFormat",
  "sendSessionAffinityHeaders",
  "sessionAffinityFormat",
  "promptCacheKeyMode",
  "supportsLongCacheRetention",
  "supportsTemperature",
  "supportsMaxOutputTokens",
  "forceAdaptiveThinking",
  "supportsCacheControlOnTools",
  "supportsEagerToolInputStreaming",
  "allowEmptySignature",
  "supportsStrictTools",
]);

export function extractExtraCompatJson(compat?: ProviderCompatConfig): string {
  if (!compat) return "";
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(compat)) {
    if (!KNOWN_VISUAL_COMPAT_KEYS.has(k) && v !== undefined) {
      extra[k] = v;
    }
  }
  return Object.keys(extra).length > 0 ? JSON.stringify(extra, null, 2) : "";
}

interface TriStateRowProps {
  label: string;
  description: string;
  value: boolean | undefined;
  autoLabel: string;
  onChange: (next: boolean | undefined) => void;
}

function TriStateCompatRow({
  label,
  description,
  value,
  autoLabel,
  onChange,
}: TriStateRowProps): ReactElement {
  const state = value === undefined ? "auto" : value ? "on" : "off";
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-background/70 px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="font-mono text-[11.5px] font-medium text-foreground">{label}</div>
        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{description}</p>
      </div>
      <div
        role="group"
        aria-label={label}
        className="inline-flex shrink-0 items-center rounded-md border bg-muted/50 p-0.5"
      >
        {(
          [
            { key: "auto", text: autoLabel, val: undefined },
            { key: "on", text: "开", val: true },
            { key: "off", text: "关", val: false },
          ] as const
        ).map((opt) => {
          const active = state === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              onClick={() => onChange(opt.val)}
              className={cn(
                "rounded px-2 py-0.5 text-[10.5px] transition-colors",
                active
                  ? "bg-background font-medium text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {opt.text}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface ProviderCompatPanelProps {
  providerKey: string;
  name: string;
  api: ProviderApiProtocol;
  baseUrl: string;
  apiKeyPreview: string;
  compatProfile: CompatProfileKey;
  compat: ProviderCompatConfig;
  headerRows: HeaderPairRow[];
  authHeader: boolean;
  extraCompatJson: string;
  extraCompatError: string | null;
  models: ModelDefinitionItem[];
  onApplyCompatProfile: (profileKey: CompatProfileKey) => void;
  onPatchCompat: (patch: Partial<ProviderCompatConfig>) => void;
  onResetCompat: () => void;
  onChangeHeaderRows: (rows: HeaderPairRow[]) => void;
  onChangeAuthHeader: (checked: boolean) => void;
  onChangeExtraCompatJson: (raw: string) => void;
}

export function ProviderCompatPanel({
  providerKey,
  name,
  api,
  baseUrl,
  apiKeyPreview,
  compatProfile,
  compat,
  headerRows,
  authHeader,
  extraCompatJson,
  extraCompatError,
  models,
  onApplyCompatProfile,
  onPatchCompat,
  onResetCompat,
  onChangeHeaderRows,
  onChangeAuthHeader,
  onChangeExtraCompatJson,
}: ProviderCompatPanelProps): ReactElement {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [expertOpen, setExpertOpen] = useState(Boolean(extraCompatJson.trim()));
  const [previewOpen, setPreviewOpen] = useState(false);
  const [copiedPreview, setCopiedPreview] = useState(false);

  const detectedOpenAI = useMemo(
    () =>
      detectOpenAICompletionsCompat({
        providerKey,
        baseUrl,
        modelId: models[0]?.id,
      }),
    [providerKey, baseUrl, models]
  );

  const relevantProfiles = useMemo(
    () => COMPAT_PROFILE_PRESETS.filter((p) => p.apis.includes(api)),
    [api]
  );

  const overrideCount = useMemo(() => countConfiguredCompatKeys(compat), [compat]);

  const thinkingFormatItems = useMemo(
    () => [
      { value: "__auto__", label: `自动探测（当前：${detectedOpenAI.thinkingFormat}）` },
      ...THINKING_FORMAT_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
    ],
    [detectedOpenAI.thinkingFormat]
  );

  const maxTokensFieldItems = useMemo(
    () => [
      { value: "__auto__", label: `自动探测（当前：${detectedOpenAI.maxTokensField}）` },
      { value: "max_tokens", label: "max_tokens（多数兼容网关）" },
      { value: "max_completion_tokens", label: "max_completion_tokens（OpenAI 官方）" },
    ],
    [detectedOpenAI.maxTokensField]
  );

  const budgetFieldItems = useMemo(
    () => [
      {
        value: "__auto__",
        label: detectedOpenAI.thinkingTokenBudgetField
          ? `自动（${detectedOpenAI.thinkingTokenBudgetField}）`
          : "不发送（默认）",
      },
      ...THINKING_TOKEN_BUDGET_FIELD_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
    ],
    [detectedOpenAI.thinkingTokenBudgetField]
  );

  const temperatureItems = useMemo(
    () =>
      api === "openai-completions" || api === "openai-responses"
        ? [
            { value: "__auto__", label: "自动（默认允许）" },
            { value: "true", label: "允许发送 temperature" },
            { value: "false", label: "禁用 temperature（o 系列 / 部分推理模型）" },
            { value: "effort-none", label: "仅 effort=none 时发送 (GPT-5.1+)" },
          ]
        : [
            { value: "__auto__", label: "自动（默认允许）" },
            { value: "true", label: "允许发送 temperature" },
            { value: "false", label: "禁用 temperature" },
          ],
    [api]
  );

  const cacheFormatItems = useMemo(
    () => [
      {
        value: "__auto__",
        label: detectedOpenAI.cacheControlFormat
          ? `自动（${detectedOpenAI.cacheControlFormat}）`
          : "自动（不注入）",
      },
      { value: "anthropic", label: "anthropic（注入 cache_control 断点）" },
    ],
    [detectedOpenAI.cacheControlFormat]
  );

  const promptCacheKeyItems = useMemo(
    () => [
      { value: "__auto__", label: "auto（自动）" },
      { value: "enabled", label: "enabled（始终发送 prompt_cache_key）" },
      { value: "disabled", label: "disabled（禁用，兼容代理推荐）" },
    ],
    []
  );

  const temperatureSelectValue =
    compat.supportsTemperature === undefined
      ? "__auto__"
      : compat.supportsTemperature === "effort-none"
        ? "effort-none"
        : compat.supportsTemperature
          ? "true"
          : "false";

  const modelsJsonPreview = useMemo(() => {
    const headersObj: Record<string, string> = {};
    for (const row of headerRows) {
      if (row.key.trim() && row.value.trim()) {
        headersObj[row.key.trim()] = row.value.trim();
      }
    }
    let mergedCompat: ProviderCompatConfig | undefined = pruneEmptyCompat(compat);
    if (extraCompatJson.trim() && !extraCompatError) {
      try {
        const parsed = JSON.parse(extraCompatJson) as Record<string, unknown>;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          mergedCompat = pruneEmptyCompat({ ...(mergedCompat ?? {}), ...parsed });
        }
      } catch {
        // Ignore parse error while typing
      }
    }
    const entry = buildPiModelsJsonProviderEntry({
      name: name || providerKey || "custom",
      api,
      baseUrl: baseUrl || "https://api.example.com/v1",
      apiKey: apiKeyPreview,
      headers: Object.keys(headersObj).length > 0 ? headersObj : undefined,
      authHeader,
      compat: mergedCompat,
      models,
    });
    return JSON.stringify(
      {
        $schema: "https://pi.dev/schemas/models.schema.json",
        providers: {
          [providerKey.trim() || "custom"]: entry,
        },
      },
      null,
      2
    );
  }, [
    api,
    apiKeyPreview,
    authHeader,
    baseUrl,
    compat,
    extraCompatError,
    extraCompatJson,
    headerRows,
    models,
    name,
    providerKey,
  ]);

  const handleAddHeaderRow = (): void => {
    onChangeHeaderRows([
      ...headerRows,
      { id: `hdr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, key: "", value: "" },
    ]);
  };

  const handleCopyPreview = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(modelsJsonPreview);
      setCopiedPreview(true);
      setTimeout(() => setCopiedPreview(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. One-click Compat Profile Picker */}
      <div className="space-y-2 rounded-xl border bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontalIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <span className="text-xs font-medium text-foreground">
              兼容方言模板（对齐 Pi Catalog）
            </span>
            {overrideCount > 0 && (
              <Badge variant="secondary" size="sm">
                已配置 {overrideCount} 项
              </Badge>
            )}
          </div>
          {overrideCount > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onResetCompat}
              className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
            >
              <RotateCcwIcon aria-hidden="true" className="size-3" />
              恢复自动探测
            </Button>
          )}
        </div>

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          一键套用经过 <code className="rounded bg-muted px-1 font-mono">earendil-works/pi</code>{" "}
          验证的厂商协议方言，再按需微调单项开关。设为「自动」的字段会跟随 Pi 的 URL 启发式探测。
        </p>

        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {relevantProfiles.map((profile) => {
            const active = compatProfile === profile.key;
            return (
              <button
                key={profile.key}
                type="button"
                title={profile.description}
                onClick={() => onApplyCompatProfile(profile.key)}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-[11.5px] transition-colors",
                  active
                    ? "border-foreground bg-foreground font-medium text-background"
                    : "border-border bg-background text-foreground/85 hover:bg-accent"
                )}
              >
                {profile.label}
              </button>
            );
          })}
          {compatProfile === "custom" && (
            <Badge variant="outline" size="sm" className="px-2 py-1 text-[11px]">
              手动自定义
            </Badge>
          )}
        </div>
      </div>

      {/* 2. Protocol-Specific Visual Controls */}
      {api === "openai-completions" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>思考参数方言 (thinkingFormat)</FieldLabel>
              <Select
                items={thinkingFormatItems}
                value={compat.thinkingFormat ?? "__auto__"}
                onValueChange={(val) =>
                  onPatchCompat({
                    thinkingFormat:
                      !val || val === "__auto__" ? undefined : (val as ThinkingFormat),
                  })
                }
              >
                <SelectTrigger className="text-xs">
                  <SelectValue placeholder="选择思考参数格式" />
                </SelectTrigger>
                <SelectPopup>
                  {thinkingFormatItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>

            <Field>
              <FieldLabel>最大输出字段 (maxTokensField)</FieldLabel>
              <Select
                items={maxTokensFieldItems}
                value={compat.maxTokensField ?? "__auto__"}
                onValueChange={(val) =>
                  onPatchCompat({
                    maxTokensField:
                      !val || val === "__auto__" ? undefined : (val as MaxTokensField),
                  })
                }
              >
                <SelectTrigger className="text-xs">
                  <SelectValue placeholder="选择 max tokens 字段" />
                </SelectTrigger>
                <SelectPopup>
                  {maxTokensFieldItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>推理预算字段 (thinkingTokenBudgetField)</FieldLabel>
              <Select
                items={budgetFieldItems}
                value={compat.thinkingTokenBudgetField ?? "__auto__"}
                onValueChange={(val) =>
                  onPatchCompat({
                    thinkingTokenBudgetField:
                      !val || val === "__auto__" ? undefined : (val as ThinkingTokenBudgetField),
                  })
                }
              >
                <SelectTrigger className="text-xs">
                  <SelectValue placeholder="不发送" />
                </SelectTrigger>
                <SelectPopup>
                  {budgetFieldItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>

            <Field>
              <FieldLabel>温度参数策略 (supportsTemperature)</FieldLabel>
              <Select
                items={temperatureItems}
                value={temperatureSelectValue}
                onValueChange={(val) => {
                  let next: SupportsTemperatureOption | undefined;
                  if (val === "true") next = true;
                  else if (val === "false") next = false;
                  else if (val === "effort-none") next = "effort-none";
                  onPatchCompat({ supportsTemperature: next });
                }}
              >
                <SelectTrigger className="text-xs">
                  <SelectValue placeholder="自动" />
                </SelectTrigger>
                <SelectPopup>
                  {temperatureItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <TriStateCompatRow
              label="supportsDeveloperRole"
              description="推理模型系统消息使用 developer 角色（仅 OpenAI 官方默认开启）"
              value={compat.supportsDeveloperRole}
              autoLabel={`自动(${detectedOpenAI.supportsDeveloperRole ? "开" : "关"})`}
              onChange={(v) => onPatchCompat({ supportsDeveloperRole: v })}
            />
            <TriStateCompatRow
              label="supportsStore"
              description="是否发送 store 参数（多数第三方网关需关闭）"
              value={compat.supportsStore}
              autoLabel={`自动(${detectedOpenAI.supportsStore ? "开" : "关"})`}
              onChange={(v) => onPatchCompat({ supportsStore: v })}
            />
            <TriStateCompatRow
              label="supportsReasoningEffort"
              description="是否支持顶层 reasoning_effort（智谱/Moonshot/Ollama 需关闭）"
              value={compat.supportsReasoningEffort}
              autoLabel={`自动(${detectedOpenAI.supportsReasoningEffort ? "开" : "关"})`}
              onChange={(v) => onPatchCompat({ supportsReasoningEffort: v })}
            />
            <TriStateCompatRow
              label="requiresReasoningContentOnAssistantMessages"
              description="多轮工具调用回放 assistant 消息时强制携带 reasoning_content（DeepSeek / Kimi）"
              value={compat.requiresReasoningContentOnAssistantMessages}
              autoLabel={`自动(${detectedOpenAI.requiresReasoningContentOnAssistantMessages ? "开" : "关"})`}
              onChange={(v) => onPatchCompat({ requiresReasoningContentOnAssistantMessages: v })}
            />
            <TriStateCompatRow
              label="supportsStrictMode"
              description="工具声明是否附加 strict 字段（Groq 及部分中转站不支持）"
              value={compat.supportsStrictMode}
              autoLabel={`自动(${detectedOpenAI.supportsStrictMode ? "开" : "关"})`}
              onChange={(v) => onPatchCompat({ supportsStrictMode: v })}
            />
            <TriStateCompatRow
              label="supportsUsageInStreaming"
              description="流式请求附加 stream_options.include_usage 统计 Token"
              value={compat.supportsUsageInStreaming}
              autoLabel={`自动(${detectedOpenAI.supportsUsageInStreaming ? "开" : "关"})`}
              onChange={(v) => onPatchCompat({ supportsUsageInStreaming: v })}
            />
          </div>

          {/* Collapsible Deep Message-Replay / Caching Compat Flags */}
          <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
            <CollapsibleTrigger
              render={
                <button
                  type="button"
                  className="flex w-full items-center justify-between rounded-lg border border-dashed px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                />
              }
            >
              <span>进阶消息回放与缓存兼容选项（代理 / 特殊推理引擎排查用）</span>
              <ChevronDownIcon
                aria-hidden="true"
                className={cn(
                  "size-3.5 transition-transform duration-200",
                  advancedOpen && "rotate-180"
                )}
              />
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="mt-2 space-y-2 pt-1">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field>
                    <FieldLabel>缓存标记格式 (cacheControlFormat)</FieldLabel>
                    <Select
                      items={cacheFormatItems}
                      value={compat.cacheControlFormat ?? "__auto__"}
                      onValueChange={(val) =>
                        onPatchCompat({
                          cacheControlFormat: val === "anthropic" ? "anthropic" : undefined,
                        })
                      }
                    >
                      <SelectTrigger className="text-xs">
                        <SelectValue placeholder="自动" />
                      </SelectTrigger>
                      <SelectPopup>
                        {cacheFormatItems.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </Field>

                  <TriStateCompatRow
                    label="zaiToolStream"
                    description="智谱 GLM 流式工具参数输出 (tool_stream)"
                    value={compat.zaiToolStream}
                    autoLabel={`自动(${detectedOpenAI.zaiToolStream ? "开" : "关"})`}
                    onChange={(v) => onPatchCompat({ zaiToolStream: v })}
                  />
                  <TriStateCompatRow
                    label="requiresToolResultName"
                    description="tool 消息强制携带工具名 name 字段"
                    value={compat.requiresToolResultName}
                    autoLabel="自动(关)"
                    onChange={(v) => onPatchCompat({ requiresToolResultName: v })}
                  />
                  <TriStateCompatRow
                    label="requiresAssistantAfterToolResult"
                    description="tool 结果与下条 user 消息之间插入过渡 assistant 消息"
                    value={compat.requiresAssistantAfterToolResult}
                    autoLabel="自动(关)"
                    onChange={(v) => onPatchCompat({ requiresAssistantAfterToolResult: v })}
                  />
                  <TriStateCompatRow
                    label="requiresNonNullAssistantContent"
                    description="纯工具调用的 assistant 消息 content 传空串而非 null"
                    value={compat.requiresNonNullAssistantContent}
                    autoLabel="自动(关)"
                    onChange={(v) => onPatchCompat({ requiresNonNullAssistantContent: v })}
                  />
                  <TriStateCompatRow
                    label="requiresToolsWithToolHistory"
                    description="历史含工具调用但本轮无工具时发送 tools: []（旧 LiteLLM）"
                    value={compat.requiresToolsWithToolHistory}
                    autoLabel="自动(关)"
                    onChange={(v) => onPatchCompat({ requiresToolsWithToolHistory: v })}
                  />
                  <TriStateCompatRow
                    label="requiresThinkingAsText"
                    description="将历史思考块转写为 <thinking> 文本标签回放"
                    value={compat.requiresThinkingAsText}
                    autoLabel="自动(关)"
                    onChange={(v) => onPatchCompat({ requiresThinkingAsText: v })}
                  />
                  <TriStateCompatRow
                    label="sendSessionAffinityHeaders"
                    description="发送会话亲和请求头提升上游 Prompt Cache 命中率"
                    value={compat.sendSessionAffinityHeaders}
                    autoLabel={`自动(${detectedOpenAI.sendSessionAffinityHeaders ? "开" : "关"})`}
                    onChange={(v) => onPatchCompat({ sendSessionAffinityHeaders: v })}
                  />
                </div>
              </div>
            </CollapsiblePanel>
          </Collapsible>
        </div>
      )}

      {api === "openai-responses" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>Prompt Cache Key 策略 (promptCacheKeyMode)</FieldLabel>
              <Select
                items={promptCacheKeyItems}
                value={compat.promptCacheKeyMode ?? "__auto__"}
                onValueChange={(val) =>
                  onPatchCompat({
                    promptCacheKeyMode:
                      !val || val === "__auto__" ? undefined : (val as PromptCacheKeyMode),
                  })
                }
              >
                <SelectTrigger className="text-xs">
                  <SelectValue placeholder="auto" />
                </SelectTrigger>
                <SelectPopup>
                  {promptCacheKeyItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>

            <Field>
              <FieldLabel>温度参数策略 (supportsTemperature)</FieldLabel>
              <Select
                items={temperatureItems}
                value={temperatureSelectValue}
                onValueChange={(val) => {
                  let next: SupportsTemperatureOption | undefined;
                  if (val === "true") next = true;
                  else if (val === "false") next = false;
                  else if (val === "effort-none") next = "effort-none";
                  onPatchCompat({ supportsTemperature: next });
                }}
              >
                <SelectTrigger className="text-xs">
                  <SelectValue placeholder="自动" />
                </SelectTrigger>
                <SelectPopup>
                  {temperatureItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <TriStateCompatRow
              label="supportsDeveloperRole"
              description="系统提示使用 developer 角色"
              value={compat.supportsDeveloperRole}
              autoLabel="自动(开)"
              onChange={(v) => onPatchCompat({ supportsDeveloperRole: v })}
            />
            <TriStateCompatRow
              label="supportsMaxOutputTokens"
              description="是否接受 max_output_tokens（部分 Codex 代理不支持）"
              value={compat.supportsMaxOutputTokens}
              autoLabel="自动(开)"
              onChange={(v) => onPatchCompat({ supportsMaxOutputTokens: v })}
            />
            <TriStateCompatRow
              label="supportsLongCacheRetention"
              description="是否支持长周期 Prompt Cache (24h / 30m)"
              value={compat.supportsLongCacheRetention}
              autoLabel="自动(开)"
              onChange={(v) => onPatchCompat({ supportsLongCacheRetention: v })}
            />
            <TriStateCompatRow
              label="supportsStrictMode"
              description="是否支持 strict JSON Schema 工具校验"
              value={compat.supportsStrictMode}
              autoLabel="自动"
              onChange={(v) => onPatchCompat({ supportsStrictMode: v })}
            />
          </div>
        </div>
      )}

      {api === "anthropic-messages" && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <TriStateCompatRow
              label="forceAdaptiveThinking"
              description="强制使用 adaptive thinking + output_config.effort（MiniMax 等兼容端需要）"
              value={compat.forceAdaptiveThinking}
              autoLabel="自动(关)"
              onChange={(v) => onPatchCompat({ forceAdaptiveThinking: v })}
            />
            <TriStateCompatRow
              label="supportsCacheControlOnTools"
              description="允许在工具定义上附加 cache_control（Fireworks 等代理需关闭）"
              value={compat.supportsCacheControlOnTools}
              autoLabel="自动(开)"
              onChange={(v) => onPatchCompat({ supportsCacheControlOnTools: v })}
            />
            <TriStateCompatRow
              label="supportsLongCacheRetention"
              description="允许发送 1h 长周期 cache_control.ttl"
              value={compat.supportsLongCacheRetention}
              autoLabel="自动(开)"
              onChange={(v) => onPatchCompat({ supportsLongCacheRetention: v })}
            />
            <TriStateCompatRow
              label="supportsEagerToolInputStreaming"
              description="工具支持 eager_input_streaming（旧代理建议关闭）"
              value={compat.supportsEagerToolInputStreaming}
              autoLabel="自动(开)"
              onChange={(v) => onPatchCompat({ supportsEagerToolInputStreaming: v })}
            />
            <TriStateCompatRow
              label="supportsStrictTools"
              description="是否支持 Anthropic strict 工具 Schema"
              value={compat.supportsStrictTools}
              autoLabel="自动(关)"
              onChange={(v) => onPatchCompat({ supportsStrictTools: v })}
            />
            <TriStateCompatRow
              label="allowEmptySignature"
              description="回放空思考签名而不转写为纯文本"
              value={compat.allowEmptySignature}
              autoLabel="自动(关)"
              onChange={(v) => onPatchCompat({ allowEmptySignature: v })}
            />
          </div>
        </div>
      )}

      {api === "google-generative-ai" && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <TriStateCompatRow
            label="supportsStrictMode"
            description="使用 Gemini VALIDATED 严格函数调用模式（Gemini 3+ 默认开启）"
            value={compat.supportsStrictMode}
            autoLabel="自动"
            onChange={(v) => onPatchCompat({ supportsStrictMode: v })}
          />
          <TriStateCompatRow
            label="supportsTemperature"
            description="是否向模型发送 temperature 采样参数"
            value={
              compat.supportsTemperature === "effort-none" ? false : compat.supportsTemperature
            }
            autoLabel="自动(开)"
            onChange={(v) => onPatchCompat({ supportsTemperature: v })}
          />
        </div>
      )}

      {/* 3. Custom Headers & authHeader */}
      <div className="space-y-2.5 rounded-xl border bg-muted/15 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-foreground">自定义请求头与鉴权方式</div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              可用于 OpenRouter 统计（HTTP-Referer / X-Title）或企业网关自定义鉴权 Header
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-foreground">
            <Switch checked={authHeader} onCheckedChange={onChangeAuthHeader} />
            <span className="font-mono text-[11px]">authHeader (Bearer)</span>
          </label>
        </div>

        {headerRows.length > 0 && (
          <div className="space-y-1.5">
            {headerRows.map((row) => (
              <div key={row.id} className="flex items-center gap-2">
                <Input
                  value={row.key}
                  onChange={(e) =>
                    onChangeHeaderRows(
                      headerRows.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r))
                    )
                  }
                  placeholder="Header 名，如 HTTP-Referer"
                  className="h-8 flex-1 font-mono text-xs"
                />
                <Input
                  value={row.value}
                  onChange={(e) =>
                    onChangeHeaderRows(
                      headerRows.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r))
                    )
                  }
                  placeholder="Header 值（支持 $ENV_VAR）"
                  className="h-8 flex-1 font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="删除请求头"
                  onClick={() => onChangeHeaderRows(headerRows.filter((r) => r.id !== row.id))}
                  className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                >
                  <Trash2Icon aria-hidden="true" className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={handleAddHeaderRow}
          className="h-7 gap-1 px-2.5 text-xs"
        >
          <PlusIcon aria-hidden="true" className="size-3" />
          添加自定义请求头
        </Button>
      </div>

      {/* 4. Expert Extra JSON Passthrough */}
      <Collapsible open={expertOpen} onOpenChange={setExpertOpen}>
        <CollapsibleTrigger
          render={
            <button
              type="button"
              className="flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium text-foreground/85 transition-colors hover:bg-accent/50"
            />
          }
        >
          <span className="flex items-center gap-1.5">
            <Code2Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <span>专家模式：扩展 Pi compat JSON 透传</span>
            {extraCompatJson.trim() && (
              <Badge variant="secondary" size="sm">
                已配置
              </Badge>
            )}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={cn("size-3.5 transition-transform duration-200", expertOpen && "rotate-180")}
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="mt-2 space-y-1.5">
            <Field>
              <Textarea
                size="sm"
                value={extraCompatJson}
                onChange={(e) => onChangeExtraCompatJson(e.target.value)}
                placeholder={`{\n  "openRouterRouting": { "only": ["anthropic"], "zdr": true },\n  "chatTemplateKwargs": { "enable_thinking": { "$var": "thinking.enabled" } }\n}`}
                className="font-mono text-[11.5px]"
                rows={4}
              />
              <FieldDescription>
                输入任意 Pi <code className="font-mono">models.schema.json</code> 支持的扩展{" "}
                <code className="font-mono">compat</code> JSON 对象（如{" "}
                <code className="font-mono">openRouterRouting</code>、
                <code className="font-mono">chatTemplateKwargs</code>、
                <code className="font-mono">vllmPriority</code>），会与上方可视化选项合并。
              </FieldDescription>
            </Field>
            {extraCompatError && (
              <p role="alert" className="text-[11px] text-destructive-foreground">
                {extraCompatError}
              </p>
            )}
          </div>
        </CollapsiblePanel>
      </Collapsible>

      {/* 5. Live Pi models.json Preview */}
      <Collapsible open={previewOpen} onOpenChange={setPreviewOpen}>
        <CollapsibleTrigger
          render={
            <button
              type="button"
              className="flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium text-foreground/85 transition-colors hover:bg-accent/50"
            />
          }
        >
          <span className="flex items-center gap-1.5">
            <Code2Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <span>预览将同步至云端沙箱的 Pi models.json（已脱敏）</span>
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={cn(
              "size-3.5 transition-transform duration-200",
              previewOpen && "rotate-180"
            )}
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="relative mt-2 rounded-xl border bg-muted/40">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => void handleCopyPreview()}
              className="absolute top-2 right-2 h-6 gap-1 bg-background/85 px-2 text-[11px]"
            >
              {copiedPreview ? (
                <>
                  <CheckIcon aria-hidden="true" className="size-3 text-emerald-600" />
                  已复制
                </>
              ) : (
                <>
                  <CopyIcon aria-hidden="true" className="size-3" />
                  复制 JSON
                </>
              )}
            </Button>
            <pre className="max-h-64 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-foreground/90">
              {modelsJsonPreview}
            </pre>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}
