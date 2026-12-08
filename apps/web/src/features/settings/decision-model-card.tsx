"use client";

import {
  CheckCircle2Icon,
  CpuIcon,
  PlayIcon,
  SaveIcon,
  SparklesIcon,
  XCircleIcon,
  ZapIcon,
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
import { cn } from "@/lib/utils";
import {
  getSystemOnePreset,
  SYSTEM_ONE_PRESETS,
  type DecisionModelMode,
  type DecisionTestResult,
  type LowConfidencePolicy,
  type ModelProviderItem,
  type SystemOnePresetKey,
  type TestWorkspaceDecisionConfigInput,
  type UpdateWorkspaceDecisionConfigInput,
  type WorkspaceDecisionConfigItem,
} from "@kova/protocol";

interface DecisionModelCardProps {
  workspaceId: string;
  providers: ModelProviderItem[];
  config: WorkspaceDecisionConfigItem | null;
  onSaveConfig: (
    input: UpdateWorkspaceDecisionConfigInput
  ) => Promise<{ ok: boolean; error?: string; config?: WorkspaceDecisionConfigItem }>;
  onTestConfig: (
    input: TestWorkspaceDecisionConfigInput
  ) => Promise<{ ok: boolean; result?: DecisionTestResult; error?: string }>;
}

const DEFAULT_TEXT_SELECT_VALUE = "__default__";

const LOW_CONFIDENCE_OPTIONS: readonly { value: LowConfidencePolicy; label: string }[] = [
  { value: "fallback_text", label: "回退至 Kova 默认文本模型复核" },
  { value: "thread", label: "保守进入二级会话" },
  { value: "inline", label: "保守直接在主群回复" },
];

export function DecisionModelCard({
  workspaceId,
  providers,
  config,
  onSaveConfig,
  onTestConfig,
}: DecisionModelCardProps): ReactElement {
  const [mode, setMode] = useState<DecisionModelMode>(config?.mode ?? "text_llm");
  const [textSelection, setTextSelection] = useState<string>(
    config?.textProviderId && config?.textModelId
      ? `${config.textProviderId}::${config.textModelId}`
      : DEFAULT_TEXT_SELECT_VALUE
  );
  const [systemOnePreset, setSystemOnePreset] = useState<SystemOnePresetKey>(
    config?.systemOnePreset ?? "typesafe"
  );
  const [systemOneBaseUrl, setSystemOneBaseUrl] = useState<string>(
    config?.systemOneBaseUrl ?? "https://api.typesafe.ai"
  );
  const [systemOneApiKey, setSystemOneApiKey] = useState<string>("");
  const [systemOneModelId, setSystemOneModelId] = useState<string>(
    config?.systemOneModelId ?? "jev-latest"
  );
  const [confidencePercent, setConfidencePercent] = useState<number>(
    Math.round((config?.confidenceThreshold ?? 0.75) * 100)
  );
  const [lowConfidencePolicy, setLowConfidencePolicy] = useState<LowConfidencePolicy>(
    config?.lowConfidencePolicy ?? "fallback_text"
  );

  const [sampleMessage, setSampleMessage] = useState(
    "@codex 帮我排查 daemon.ts 的断线重连逻辑并修复"
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ tone: "ok" | "error"; text: string } | null>(
    null
  );
  const [testResult, setTestResult] = useState<DecisionTestResult | null>(null);

  const textModelOptions = useMemo(() => {
    const items: {
      value: string;
      label: string;
      providerId: string | null;
      modelId: string | null;
    }[] = [
      {
        value: DEFAULT_TEXT_SELECT_VALUE,
        label: "跟随 Kova 默认模型（自动关闭思考）",
        providerId: null,
        modelId: null,
      },
    ];
    for (const provider of providers) {
      if (!provider.enabled) continue;
      for (const model of provider.models) {
        items.push({
          value: `${provider.id}::${model.id}`,
          label: `${provider.name} / ${model.id}`,
          providerId: provider.id,
          modelId: model.id,
        });
      }
    }
    return items;
  }, [providers]);

  const buildPayload = (): UpdateWorkspaceDecisionConfigInput => {
    const selected = textModelOptions.find((o) => o.value === textSelection);
    return {
      workspaceId,
      mode,
      textProviderId: selected?.providerId ?? null,
      textModelId: selected?.modelId ?? null,
      systemOnePreset,
      systemOneBaseUrl: systemOneBaseUrl.trim(),
      ...(systemOneApiKey.trim() ? { systemOneApiKey: systemOneApiKey.trim() } : {}),
      systemOneModelId: systemOneModelId.trim() || "jev-latest",
      confidenceThreshold: confidencePercent / 100,
      lowConfidencePolicy,
    };
  };

  const handleSelectPreset = (nextPreset: SystemOnePresetKey): void => {
    setSystemOnePreset(nextPreset);
    const tpl = getSystemOnePreset(nextPreset);
    if (nextPreset !== "custom") {
      setSystemOneBaseUrl(tpl.baseUrl);
      if (!systemOneModelId.trim()) {
        setSystemOneModelId(tpl.defaultModelId);
      }
    }
  };

  const handleSave = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      const res = await onSaveConfig(buildPayload());
      if (res.ok) {
        setSystemOneApiKey("");
        setSaveFeedback({ tone: "ok", text: "决策模型配置已保存" });
      } else {
        setSaveFeedback({ tone: "error", text: res.error ?? "保存失败" });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (): Promise<void> => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const payload = buildPayload();
      const res = await onTestConfig({
        workspaceId,
        sampleMessage: sampleMessage.trim() || undefined,
        draft: payload,
      });
      if (res.result) {
        setTestResult(res.result);
      } else {
        setTestResult({
          ok: false,
          message: res.error ?? "测试请求失败",
          latencyMs: 0,
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const isSystemOneReady = Boolean(config?.hasSystemOneApiKey || systemOneApiKey.trim());
  const hasEnabledTextProvider = providers.some((p) => p.enabled && p.models.length > 0);
  const statusReady = mode === "system_one" ? isSystemOneReady : hasEnabledTextProvider;

  return (
    <div className="space-y-4 rounded-2xl border bg-card/60 p-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border bg-background text-violet-600 dark:text-violet-300">
            <ZapIcon aria-hidden="true" className="size-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">决策模型</span>
              <Badge variant={statusReady ? "success" : "warning"} size="sm">
                {statusReady ? "已就绪" : mode === "system_one" ? "需填 API Key" : "跟随默认模型"}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              用于在群聊智能体回复前静默判定直接主群轻回或开启独立二级会话。支持传统文本模型（Structured
              Output 无思考模式）及 TypeSafe Jev 专用 System One 决策模型。
            </p>
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          disabled={saving}
          onClick={() => void handleSave()}
          className="gap-1.5"
        >
          <SaveIcon aria-hidden="true" className="size-3.5" />
          {saving ? "保存中..." : "保存决策配置"}
        </Button>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setMode("text_llm")}
          className={cn(
            "flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors",
            mode === "text_llm"
              ? "border-foreground bg-accent/55"
              : "border-border/80 bg-background/70 hover:bg-accent/30"
          )}
        >
          <span
            className={cn(
              "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border",
              mode === "text_llm"
                ? "border-foreground/20 bg-background text-foreground"
                : "bg-muted/50 text-muted-foreground"
            )}
          >
            <CpuIcon aria-hidden="true" className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-foreground">
              传统文本模型（Structured Output）
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
              默认复用 Kova 默认服务商的无思考版本，通过 JSON Schema / Tool Use
              一次输出路由与短标题。
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMode("system_one")}
          className={cn(
            "flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors",
            mode === "system_one"
              ? "border-foreground bg-accent/55"
              : "border-border/80 bg-background/70 hover:bg-accent/30"
          )}
        >
          <span
            className={cn(
              "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border",
              mode === "system_one"
                ? "border-violet-500/30 bg-violet-500/12 text-violet-600 dark:text-violet-300"
                : "bg-muted/50 text-muted-foreground"
            )}
          >
            <SparklesIcon aria-hidden="true" className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <span>专用决策模型（System One）</span>
              <Badge variant="outline" size="sm" className="h-4 px-1 text-[9.5px]">
                Jev
              </Badge>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
              接入 TypeSafe AI / Vercel AI Gateway 的{" "}
              <code className="font-mono">/v1/systemone</code>
              ，零文本生成、毫秒级输出概率与置信度，支持低置信度自动回退。
            </p>
          </div>
        </button>
      </div>

      {/* Mode Body */}
      {mode === "text_llm" ? (
        <div className="space-y-3 rounded-xl border bg-background/70 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-foreground">指定判断模型</div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                未指定时自动使用工作区全局默认模型，并按协议强制关闭深度思考。
              </p>
            </div>
            <div className="w-full sm:w-72">
              <Select
                items={textModelOptions.map((o) => ({ value: o.value, label: o.label }))}
                value={textSelection}
                onValueChange={(val) => {
                  if (val) setTextSelection(val);
                }}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="跟随 Kova 默认模型" />
                </SelectTrigger>
                <SelectPopup>
                  {textModelOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
            <span className="rounded-md bg-muted/70 px-2 py-0.5">
              协议适配：OpenAI JSON Schema / Anthropic Tool / Gemini Schema
            </span>
            <span className="rounded-md bg-muted/70 px-2 py-0.5">思考模式：强制关闭</span>
            <span className="rounded-md bg-muted/70 px-2 py-0.5">超时自动兜底：4.5s</span>
          </div>
        </div>
      ) : (
        <div className="space-y-3.5 rounded-xl border bg-background/70 p-3.5">
          {/* System One Preset Pills */}
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-foreground">接入方式</div>
            <div className="flex flex-wrap gap-1.5">
              {SYSTEM_ONE_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => handleSelectPreset(preset.key)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                    systemOnePreset === preset.key
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {getSystemOnePreset(systemOnePreset).description}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-foreground">Base URL</label>
              <Input
                value={systemOneBaseUrl}
                onChange={(e) => setSystemOneBaseUrl(e.target.value)}
                placeholder="https://api.typesafe.ai"
                className="h-8 font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-foreground">模型 ID</label>
              <Input
                value={systemOneModelId}
                onChange={(e) => setSystemOneModelId(e.target.value)}
                placeholder="jev-latest"
                className="h-8 font-mono text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-foreground">API Key</label>
                {config?.hasSystemOneApiKey && (
                  <span className="font-mono text-[10.5px] text-emerald-600 dark:text-emerald-400">
                    已加密保存：{config.systemOneApiKeyMasked}（留空则保持不变）
                  </span>
                )}
              </div>
              <Input
                type="password"
                value={systemOneApiKey}
                onChange={(e) => setSystemOneApiKey(e.target.value)}
                placeholder={
                  config?.hasSystemOneApiKey
                    ? "输入新 Key 以覆盖，留空保持当前配置"
                    : getSystemOnePreset(systemOnePreset).apiKeyPlaceholder
                }
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-foreground">置信度阈值</span>
                <span className="font-mono text-muted-foreground tabular-nums">
                  {confidencePercent}%
                </span>
              </div>
              <input
                type="range"
                min={50}
                max={95}
                step={5}
                value={confidencePercent}
                onChange={(e) => setConfidencePercent(Number(e.target.value))}
                className="w-full accent-foreground"
              />
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium text-foreground">低置信度回退策略</div>
              <Select
                items={LOW_CONFIDENCE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                value={lowConfidencePolicy}
                onValueChange={(val) => {
                  if (val === "fallback_text" || val === "thread" || val === "inline") {
                    setLowConfidencePolicy(val);
                  }
                }}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {LOW_CONFIDENCE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
        </div>
      )}

      {saveFeedback && (
        <div
          className={cn(
            "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs",
            saveFeedback.tone === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-destructive/30 bg-destructive/10 text-destructive"
          )}
        >
          {saveFeedback.tone === "ok" ? (
            <CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0" />
          ) : (
            <XCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          )}
          <span>{saveFeedback.text}</span>
        </div>
      )}

      {/* Interactive Routing Simulator */}
      <div className="space-y-2 border-t pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-foreground">在线判定调试</span>
          <div className="flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setSampleMessage("@kova 帮我解释一下 SSE 和 WebSocket 的核心区别")}
              className="rounded-md bg-muted/70 px-2 py-0.5 text-muted-foreground hover:text-foreground"
            >
              轻问答示例
            </button>
            <button
              type="button"
              onClick={() => setSampleMessage("@codex 帮我排查 daemon.ts 断线重连问题并修复")}
              className="rounded-md bg-muted/70 px-2 py-0.5 text-muted-foreground hover:text-foreground"
            >
              重任务示例
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Input
            value={sampleMessage}
            onChange={(e) => setSampleMessage(e.target.value)}
            placeholder="输入一条模拟群聊消息测试决策效果…"
            className="h-8 flex-1 text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={testing}
            onClick={() => void handleTest()}
            className="h-8 shrink-0 gap-1.5 px-3 text-xs"
          >
            <PlayIcon aria-hidden="true" className="size-3" />
            {testing ? "判定中..." : "测试判定"}
          </Button>
        </div>

        {testResult && (
          <div
            className={cn(
              "space-y-1.5 rounded-xl border px-3 py-2.5 text-xs",
              testResult.ok
                ? "border-emerald-500/25 bg-emerald-500/[0.05]"
                : "border-amber-500/30 bg-amber-500/[0.06]"
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-foreground">{testResult.message}</span>
              <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                {testResult.modelLabel ? `${testResult.modelLabel} · ` : ""}
                {testResult.latencyMs}ms
              </span>
            </div>
            {testResult.decision && (
              <div className="flex flex-wrap gap-1.5 font-mono text-[10.5px] text-muted-foreground">
                <span className="rounded bg-background/90 px-1.5 py-0.5">
                  route={testResult.decision.route}
                </span>
                <span className="rounded bg-background/90 px-1.5 py-0.5">
                  category={testResult.decision.category}
                </span>
                <span className="rounded bg-background/90 px-1.5 py-0.5">
                  confidence={testResult.decision.confidence.toFixed(2)}
                </span>
                {testResult.decision.threadTitle && (
                  <span className="rounded bg-background/90 px-1.5 py-0.5">
                    title={testResult.decision.threadTitle}
                  </span>
                )}
                {testResult.decision.rawScores?.needsToolsProbability !== undefined && (
                  <span className="rounded bg-background/90 px-1.5 py-0.5">
                    needsTools={testResult.decision.rawScores.needsToolsProbability.toFixed(2)}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
