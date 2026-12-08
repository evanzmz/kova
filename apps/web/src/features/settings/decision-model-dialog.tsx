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
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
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

export interface DecisionModelDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  providers: ModelProviderItem[];
  config: WorkspaceDecisionConfigItem | null;
  onSaveConfig: (
    input: UpdateWorkspaceDecisionConfigInput
  ) => Promise<{ ok: boolean; error?: string; config?: WorkspaceDecisionConfigItem }>;
  onTestConfig: (
    input: TestWorkspaceDecisionConfigInput
  ) => Promise<{ ok: boolean; result?: DecisionTestResult; error?: string }>;
  onSaved?: (message: string) => void;
}

const DEFAULT_TEXT_SELECT_VALUE = "__default__";

const LOW_CONFIDENCE_OPTIONS: readonly { value: LowConfidencePolicy; label: string }[] = [
  { value: "fallback_text", label: "回退至 Kova 默认文本模型复核" },
  { value: "thread", label: "保守进入二级会话" },
  { value: "inline", label: "保守直接在主群回复" },
];

export function DecisionModelDialog({
  open,
  onOpenChange,
  workspaceId,
  providers,
  config,
  onSaveConfig,
  onTestConfig,
  onSaved,
}: DecisionModelDialogProps): ReactElement {
  // 弹窗默认选中「专用决策模型」Tab，同时在标签上提示当前生效的模式
  const [mode, setMode] = useState<DecisionModelMode>("system_one");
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
  const [saveError, setSaveError] = useState<string | null>(null);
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
    setSaveError(null);
    try {
      const res = await onSaveConfig(buildPayload());
      if (res.ok) {
        setSystemOneApiKey("");
        onOpenChange(false);
        onSaved?.(
          mode === "system_one"
            ? "已保存并启用「专用决策模型（System One）」"
            : "已保存并启用「文本模型」作为群聊决策路由"
        );
      } else {
        setSaveError(res.error ?? "保存失败");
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

  const savedMode: DecisionModelMode = config?.mode ?? "text_llm";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg border bg-muted/50 text-violet-600 dark:text-violet-300">
              <ZapIcon aria-hidden="true" className="size-3.5" />
            </span>
            <span>决策模型配置</span>
          </DialogTitle>
          <DialogDescription>
            用于在群聊智能体回复前静默判定直接主群轻回或开启独立二级会话。
          </DialogDescription>
        </DialogHeader>

        <DialogPanel className="space-y-4">
          <Tabs
            value={mode}
            onValueChange={(value) => {
              if (value === "system_one" || value === "text_llm") {
                setMode(value);
                setTestResult(null);
                setSaveError(null);
              }
            }}
          >
            <TabsList className="w-full">
              <TabsTab value="system_one" className="gap-1.5">
                <SparklesIcon aria-hidden="true" className="size-3.5 text-violet-500" />
                <span>专用决策模型</span>
                <Badge variant="outline" size="sm" className="h-4 px-1 text-[9.5px]">
                  Jev
                </Badge>
                {savedMode === "system_one" && (
                  <span className="py-0.2 rounded-full bg-emerald-500/15 px-1.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                    生效中
                  </span>
                )}
              </TabsTab>
              <TabsTab value="text_llm" className="gap-1.5">
                <CpuIcon aria-hidden="true" className="size-3.5" />
                <span>文本模型</span>
                {savedMode === "text_llm" && (
                  <span className="py-0.2 rounded-full bg-emerald-500/15 px-1.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                    生效中
                  </span>
                )}
              </TabsTab>
            </TabsList>

            {/* Tab 1 (Default): 专用决策模型 (System One) */}
            <TabsPanel value="system_one" className="pt-2">
              <div className="space-y-3.5 rounded-xl border bg-muted/20 p-3.5">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  接入 TypeSafe AI / Vercel AI Gateway 的{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                    /v1/systemone
                  </code>
                  ，零文本生成、毫秒级输出概率与置信度，支持低置信度自动回退。
                </p>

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
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-medium text-foreground">API Key</label>
                      {config?.hasSystemOneApiKey && (
                        <span className="font-mono text-[10.5px] text-emerald-600 dark:text-emerald-400">
                          已加密保存：{config.systemOneApiKeyMasked}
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
                      items={LOW_CONFIDENCE_OPTIONS.map((o) => ({
                        value: o.value,
                        label: o.label,
                      }))}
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
            </TabsPanel>

            {/* Tab 2: 文本模型 (Structured Output) */}
            <TabsPanel value="text_llm" className="pt-2">
              <div className="space-y-3 rounded-xl border bg-muted/20 p-3.5">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  默认复用工作区全局默认模型的无思考版本，通过 Structured Output（JSON Schema / Tool
                  Use）一次输出路由判定与二级会话短标题。
                </p>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-foreground">指定判断模型</div>
                  <Select
                    items={textModelOptions.map((o) => ({ value: o.value, label: o.label }))}
                    value={textSelection}
                    onValueChange={(val) => {
                      if (val) setTextSelection(val);
                    }}
                  >
                    <SelectTrigger className="h-8 w-full text-xs">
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
                  <p className="text-[11px] text-muted-foreground">
                    未单独指定时自动跟随工作区全局默认模型，并在请求时强制关闭深度思考。
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] text-muted-foreground">
                  <span className="rounded-md bg-background px-2 py-0.5 ring-1 ring-border/70">
                    OpenAI JSON Schema / Anthropic Tool / Gemini Schema
                  </span>
                  <span className="rounded-md bg-background px-2 py-0.5 ring-1 ring-border/70">
                    思考模式：强制关闭
                  </span>
                  <span className="rounded-md bg-background px-2 py-0.5 ring-1 ring-border/70">
                    超时兜底：4.5s
                  </span>
                </div>
              </div>
            </TabsPanel>
          </Tabs>

          {saveError && (
            <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <XCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span>{saveError}</span>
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
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    {testResult.ok ? (
                      <CheckCircle2Icon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-emerald-600"
                      />
                    ) : (
                      <XCircleIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-amber-600"
                      />
                    )}
                    {testResult.message}
                  </span>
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
        </DialogPanel>

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-[11px] text-muted-foreground">
            当前生效：
            <strong className="font-medium text-foreground">
              {savedMode === "system_one" ? "专用决策模型" : "文本模型"}
            </strong>
          </span>
          <div className="flex items-center gap-2">
            <DialogClose render={<Button type="button" variant="ghost" />}>取消</DialogClose>
            <Button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="gap-1.5"
            >
              <SaveIcon aria-hidden="true" className="size-3.5" />
              {saving
                ? "保存中..."
                : mode === "system_one"
                  ? "保存并启用专用决策"
                  : "保存并启用文本模型"}
            </Button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
