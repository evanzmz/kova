"use client";

import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  DownloadCloudIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  PlugZapIcon,
  ShieldCheckIcon,
  SparklesIcon,
  WrenchIcon,
} from "lucide-react";
import { type FormEvent, type ReactElement, useMemo, useState } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  countConfiguredCompatKeys,
  getCompatProfileTemplate,
  getProviderPreset,
  isKeylessEndpoint,
  PROVIDER_API_PROTOCOL_OPTIONS,
  PROVIDER_PRESET_CATEGORIES,
  PROVIDER_PRESETS,
  pruneEmptyCompat,
  resolveProviderEndpointUrl,
  sanitizeHeadersMap,
  type CompatProfileKey,
  type CreateModelProviderInput,
  type DiscoverProviderModelsInput,
  type DiscoverProviderModelsResult,
  type ModelDefinitionItem,
  type ModelProviderItem,
  type ProviderApiProtocol,
  type ProviderCompatConfig,
  type ProviderPresetCategory,
  type ProviderPresetKey,
  type ProviderPresetTemplate,
  type ProviderScope,
  type ProviderTestResult,
  type TestDraftProviderInput,
  type UpdateModelProviderInput,
} from "@kova/protocol";
import {
  extractExtraCompatJson,
  type HeaderPairRow,
  ProviderCompatPanel,
} from "./provider-compat-panel";
import { ProviderModelsPanel } from "./provider-models-panel";

export interface ProviderDraftForm {
  mode: "create" | "edit";
  editingId?: string;
  scope: ProviderScope;
  hasSavedApiKey?: boolean;
  savedApiKeyMasked?: string;
  preset: ProviderPresetKey;
  providerKey: string;
  name: string;
  api: ProviderApiProtocol;
  baseUrl: string;
  apiKey: string;
  clearApiKey?: boolean;
  headerRows: HeaderPairRow[];
  authHeader: boolean;
  compatProfile: CompatProfileKey;
  compat: ProviderCompatConfig;
  extraCompatJson: string;
  models: ModelDefinitionItem[];
  defaultModelId: string;
  enabled: boolean;
  isDefault: boolean;
}

const PROTOCOL_ITEMS = PROVIDER_API_PROTOCOL_OPTIONS.map((item) => ({
  label: item.label,
  value: item.value,
}));

function headersToRows(headers?: Record<string, string>): HeaderPairRow[] {
  if (!headers) return [];
  return Object.entries(headers).map(([key, value], idx) => ({
    id: `hdr-init-${idx}-${key}`,
    key,
    value,
  }));
}

function rowsToHeaders(rows: HeaderPairRow[]): Record<string, string> | undefined {
  const map: Record<string, string> = {};
  for (const row of rows) {
    if (row.key.trim() && row.value.trim()) {
      map[row.key.trim()] = row.value.trim();
    }
  }
  return sanitizeHeadersMap(map);
}

export function createDraftFromPreset(
  template: ProviderPresetTemplate,
  isFirstProvider: boolean,
  scope: ProviderScope = "workspace"
): ProviderDraftForm {
  const compat = template.compat ? { ...template.compat } : {};
  return {
    mode: "create",
    scope,
    preset: template.preset,
    providerKey: template.defaultProviderKey,
    name: template.label,
    api: template.api,
    baseUrl: template.baseUrl,
    apiKey: "",
    headerRows: headersToRows(template.headers),
    authHeader: Boolean(template.authHeader),
    compatProfile: template.compatProfile,
    compat,
    extraCompatJson: extractExtraCompatJson(compat),
    models: template.models.map((m) => ({
      ...m,
      ...(m.input ? { input: [...m.input] } : {}),
      ...(m.thinkingLevelMap ? { thinkingLevelMap: { ...m.thinkingLevelMap } } : {}),
      ...(m.compat ? { compat: { ...m.compat } } : {}),
    })),
    defaultModelId: template.defaultModelId,
    enabled: true,
    isDefault: isFirstProvider,
  };
}

export function createDraftFromExisting(provider: ModelProviderItem): ProviderDraftForm {
  const compat = provider.compat ? { ...provider.compat } : {};
  return {
    mode: "edit",
    editingId: provider.id,
    scope: provider.scope === "user" ? "user" : "workspace",
    hasSavedApiKey: provider.hasApiKey,
    savedApiKeyMasked: provider.apiKeyMasked,
    preset: provider.preset,
    providerKey: provider.providerKey,
    name: provider.name,
    api: provider.api,
    baseUrl: provider.baseUrl,
    apiKey: "",
    headerRows: headersToRows(provider.headers),
    authHeader: Boolean(provider.authHeader),
    compatProfile:
      provider.compatProfile ?? (countConfiguredCompatKeys(compat) > 0 ? "custom" : "auto"),
    compat,
    extraCompatJson: extractExtraCompatJson(compat),
    models: provider.models.map((m) => ({
      ...m,
      ...(m.input ? { input: [...m.input] } : {}),
      ...(m.thinkingLevelMap ? { thinkingLevelMap: { ...m.thinkingLevelMap } } : {}),
      ...(m.compat ? { compat: { ...m.compat } } : {}),
      ...(m.headers ? { headers: { ...m.headers } } : {}),
    })),
    defaultModelId: provider.defaultModelId ?? provider.models[0]?.id ?? "",
    enabled: provider.enabled,
    isDefault: provider.isDefault,
  };
}

interface ProviderFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  canCreateWorkspaceProvider?: boolean;
  initialDraft: ProviderDraftForm;
  onCreateProvider: (
    input: CreateModelProviderInput
  ) => Promise<{ ok: boolean; error?: string; provider?: ModelProviderItem }>;
  onUpdateProvider: (
    providerId: string,
    input: UpdateModelProviderInput
  ) => Promise<{ ok: boolean; error?: string; provider?: ModelProviderItem }>;
  onTestDraftProvider: (
    input: TestDraftProviderInput
  ) => Promise<{ ok: boolean; result?: ProviderTestResult; error?: string }>;
  onDiscoverProviderModels: (
    input: DiscoverProviderModelsInput
  ) => Promise<DiscoverProviderModelsResult>;
  onSaved: (message: string) => void;
}

export function ProviderFormDialog({
  open,
  onOpenChange,
  workspaceId,
  canCreateWorkspaceProvider = true,
  initialDraft,
  onCreateProvider,
  onUpdateProvider,
  onTestDraftProvider,
  onDiscoverProviderModels,
  onSaved,
}: ProviderFormDialogProps): ReactElement {
  const [draft, setDraft] = useState<ProviderDraftForm>(initialDraft);
  const [activeTab, setActiveTab] = useState<string>("connection");
  const [presetCategory, setPresetCategory] = useState<"all" | ProviderPresetCategory>("all");
  const [advancedConnectionOpen, setAdvancedConnectionOpen] = useState<boolean>(
    () => Boolean(getProviderPreset(initialDraft.preset).isCustom) || initialDraft.mode === "edit"
  );
  const [showApiKey, setShowApiKey] = useState(false);
  const [extraCompatError, setExtraCompatError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Draft test state
  const [testingMode, setTestingMode] = useState<"quick" | "deep" | null>(null);
  const [testingModelId, setTestingModelId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);

  // Remote model discovery state
  const [discovering, setDiscovering] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<ModelDefinitionItem[] | null>(null);
  const [discoverInfo, setDiscoverInfo] = useState<{ tone: "ok" | "error"; text: string } | null>(
    null
  );

  const currentPresetMeta = getProviderPreset(draft.preset);
  const keyless = isKeylessEndpoint(draft.preset, draft.baseUrl);
  const visiblePresets = useMemo(
    () =>
      presetCategory === "all"
        ? PROVIDER_PRESETS
        : PROVIDER_PRESETS.filter((p) => p.category === presetCategory),
    [presetCategory]
  );
  const defaultModelSelectItems = useMemo(
    () =>
      draft.models.map((m) => ({
        value: m.id,
        label: m.name && m.name !== m.id ? `${m.id}（${m.name}）` : m.id,
      })),
    [draft.models]
  );
  const resolvedEndpointPreview = useMemo(
    () =>
      resolveProviderEndpointUrl(
        draft.api,
        draft.baseUrl,
        draft.defaultModelId || draft.models[0]?.id || "model-id"
      ),
    [draft.api, draft.baseUrl, draft.defaultModelId, draft.models]
  );

  const buildMergedCompat = (
    baseCompat: ProviderCompatConfig,
    rawExtraJson: string
  ): { compat?: ProviderCompatConfig; error: string | null } => {
    const trimmed = rawExtraJson.trim();
    if (!trimmed) {
      return { compat: pruneEmptyCompat(baseCompat), error: null };
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { compat: pruneEmptyCompat(baseCompat), error: "扩展 compat 必须是 JSON 对象" };
      }
      return {
        compat: pruneEmptyCompat({
          ...baseCompat,
          ...(parsed as Record<string, unknown>),
        }),
        error: null,
      };
    } catch (err) {
      return {
        compat: pruneEmptyCompat(baseCompat),
        error: `JSON 格式错误：${err instanceof Error ? err.message : "无法解析"}`,
      };
    }
  };

  const compatBadgeCount = useMemo(() => {
    const compatKeys = countConfiguredCompatKeys(draft.compat);
    const headerKeys = rowsToHeaders(draft.headerRows)
      ? Object.keys(rowsToHeaders(draft.headerRows)!).length
      : 0;
    return compatKeys + headerKeys + (draft.authHeader ? 1 : 0);
  }, [draft.authHeader, draft.compat, draft.headerRows]);

  const handleApplyPreset = (presetKey: ProviderPresetKey): void => {
    const template = getProviderPreset(presetKey);
    const next = createDraftFromPreset(template, draft.isDefault, draft.scope);
    setDraft((prev) => ({
      ...next,
      scope: prev.scope,
      apiKey: prev.apiKey,
      enabled: prev.enabled,
      isDefault: prev.isDefault,
    }));
    setAdvancedConnectionOpen(Boolean(template.isCustom));
    setTestResult(null);
    setDiscoveredModels(null);
    setDiscoverInfo(null);
    setExtraCompatError(null);
    setFormError(null);
  };

  const handleApplyCompatProfile = (profileKey: CompatProfileKey): void => {
    const template = getCompatProfileTemplate(profileKey);
    setDraft((prev) => ({
      ...prev,
      compatProfile: profileKey,
      compat: { ...template.compat },
    }));
    setTestResult(null);
  };

  const handlePatchCompat = (patch: Partial<ProviderCompatConfig>): void => {
    setDraft((prev) => {
      const nextCompat: ProviderCompatConfig = { ...prev.compat, ...patch };
      for (const [k, v] of Object.entries(nextCompat)) {
        if (v === undefined) delete nextCompat[k];
      }
      return {
        ...prev,
        compatProfile: countConfiguredCompatKeys(nextCompat) === 0 ? "auto" : "custom",
        compat: nextCompat,
      };
    });
  };

  const handleResetCompat = (): void => {
    setDraft((prev) => ({
      ...prev,
      compatProfile: "auto",
      compat: {},
      extraCompatJson: "",
    }));
    setExtraCompatError(null);
  };

  const runDraftTest = async (options?: {
    targetModelId?: string;
    deepCheck?: boolean;
    overrideCompat?: ProviderCompatConfig;
    overrideAuthHeader?: boolean;
  }): Promise<void> => {
    if (testingMode) return;
    if (!draft.baseUrl.trim()) {
      setFormError("请先填写 Base URL 再测试连接");
      return;
    }
    const baseCompat = options?.overrideCompat ?? draft.compat;
    const { compat: mergedCompat, error: jsonErr } = buildMergedCompat(
      baseCompat,
      draft.extraCompatJson
    );
    if (jsonErr) {
      setExtraCompatError(jsonErr);
      setActiveTab("compat");
      return;
    }

    const deep = Boolean(options?.deepCheck);
    const targetModelId = options?.targetModelId || draft.defaultModelId || draft.models[0]?.id;
    setTestingMode(deep ? "deep" : "quick");
    if (options?.targetModelId) setTestingModelId(options.targetModelId);
    setFormError(null);
    try {
      const res = await onTestDraftProvider({
        workspaceId,
        providerId: draft.mode === "edit" ? draft.editingId : undefined,
        providerKey: draft.providerKey.trim() || undefined,
        name: draft.name.trim() || undefined,
        preset: draft.preset,
        api: draft.api,
        baseUrl: draft.baseUrl.trim(),
        apiKey: draft.apiKey.trim() || undefined,
        headers: rowsToHeaders(draft.headerRows),
        authHeader: options?.overrideAuthHeader ?? draft.authHeader,
        compat: mergedCompat,
        models: draft.models,
        targetModelId,
        deepCheck: deep,
      });
      if (res.result) {
        setTestResult(res.result);
      } else {
        setTestResult({
          ok: false,
          latencyMs: 0,
          modelId: targetModelId ?? "",
          message: res.error ?? "测试连接失败",
          testedAt: new Date().toISOString(),
        });
      }
    } finally {
      setTestingMode(null);
      setTestingModelId(null);
    }
  };

  const handleApplyDiagnosticAndRetry = async (): Promise<void> => {
    const diag = testResult?.diagnostic;
    if (!diag) return;
    const nextCompat: ProviderCompatConfig = {
      ...draft.compat,
      ...(diag.suggestedCompatPatch ?? {}),
    };
    const nextAuthHeader = diag.suggestedAuthHeader ? true : draft.authHeader;
    setDraft((prev) => ({
      ...prev,
      compatProfile:
        diag.suggestedCompatPatch && Object.keys(diag.suggestedCompatPatch).length > 0
          ? "custom"
          : prev.compatProfile,
      compat: nextCompat,
      authHeader: nextAuthHeader,
    }));
    await runDraftTest({
      targetModelId: testResult?.modelId || undefined,
      deepCheck: Boolean(testResult?.compatChecks?.length),
      overrideCompat: nextCompat,
      overrideAuthHeader: nextAuthHeader,
    });
  };

  const handleDiscoverModels = async (): Promise<void> => {
    if (discovering) return;
    if (!draft.baseUrl.trim()) {
      setDiscoverInfo({ tone: "error", text: "请先填写 Base URL" });
      setAdvancedConnectionOpen(true);
      return;
    }
    setDiscovering(true);
    setDiscoverInfo(null);
    try {
      const res = await onDiscoverProviderModels({
        workspaceId,
        providerId: draft.mode === "edit" ? draft.editingId : undefined,
        preset: draft.preset,
        api: draft.api,
        baseUrl: draft.baseUrl.trim(),
        apiKey: draft.apiKey.trim() || undefined,
        headers: rowsToHeaders(draft.headerRows),
        authHeader: draft.authHeader,
      });
      if (res.ok) {
        setDiscoveredModels(res.models);
        setDiscoverInfo({
          tone: "ok",
          text: `${res.message ?? `发现 ${res.models.length} 个模型`}${res.sourceUrl ? ` · ${res.sourceUrl}` : ""}`,
        });
      } else {
        setDiscoveredModels(null);
        setDiscoverInfo({ tone: "error", text: res.error ?? "未能拉取模型列表" });
      }
    } finally {
      setDiscovering(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) return;

    const trimmedName = draft.name.trim();
    const trimmedBaseUrl = draft.baseUrl.trim();
    const trimmedApiKey = draft.apiKey.trim();

    if (!trimmedName) {
      setFormError("请输入服务商显示名称");
      setActiveTab("connection");
      return;
    }
    if (!trimmedBaseUrl) {
      setFormError("请输入 Base URL");
      setActiveTab("connection");
      return;
    }
    if (draft.mode === "create" && !trimmedApiKey && !keyless) {
      setFormError("请输入 API Key（本地 Ollama / vLLM 等免密钥地址可留空）");
      setActiveTab("connection");
      return;
    }
    if (draft.models.length === 0) {
      setFormError("请至少保留一个可用模型 ID");
      setActiveTab("models");
      return;
    }

    const { compat: finalCompat, error: jsonErr } = buildMergedCompat(
      draft.compat,
      draft.extraCompatJson
    );
    if (jsonErr) {
      setExtraCompatError(jsonErr);
      setActiveTab("compat");
      return;
    }

    const finalHeaders = rowsToHeaders(draft.headerRows);

    setSubmitting(true);
    setFormError(null);
    try {
      if (draft.mode === "create") {
        const res = await onCreateProvider({
          workspaceId,
          scope: canCreateWorkspaceProvider ? draft.scope : "user",
          preset: draft.preset,
          providerKey: draft.providerKey.trim() || undefined,
          name: trimmedName,
          api: draft.api,
          baseUrl: trimmedBaseUrl,
          apiKey: trimmedApiKey || undefined,
          headers: finalHeaders,
          authHeader: draft.authHeader || undefined,
          compatProfile: draft.compatProfile,
          compat: finalCompat,
          models: draft.models,
          defaultModelId: draft.defaultModelId || draft.models[0].id,
          enabled: draft.enabled,
          isDefault: draft.isDefault,
        });
        if (!res.ok) {
          setFormError(res.error ?? "添加服务商失败");
          return;
        }
        onSaved(`已添加服务商「${trimmedName}」，密钥已加密保存。`);
        onOpenChange(false);
      } else if (draft.editingId) {
        const res = await onUpdateProvider(draft.editingId, {
          name: trimmedName,
          api: draft.api,
          baseUrl: trimmedBaseUrl,
          ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
          ...(draft.clearApiKey && !trimmedApiKey ? { clearApiKey: true } : {}),
          headers: finalHeaders ?? null,
          authHeader: draft.authHeader,
          compatProfile: draft.compatProfile,
          compat: finalCompat ?? null,
          models: draft.models,
          defaultModelId: draft.defaultModelId || draft.models[0].id,
          enabled: draft.enabled,
          isDefault: draft.isDefault,
        });
        if (!res.ok) {
          setFormError(res.error ?? "保存修改失败");
          return;
        }
        onSaved(`已更新服务商「${trimmedName}」。`);
        onOpenChange(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const maskedKeyForPreview = draft.apiKey.trim()
    ? `${draft.apiKey.trim().slice(0, 4)}••••`
    : draft.mode === "edit" && draft.hasSavedApiKey
      ? (draft.savedApiKeyMasked ?? "sk-••••")
      : keyless
        ? draft.preset === "ollama"
          ? "ollama"
          : "no-key"
        : "<API_KEY>";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ProductBrandIcon hint={draft.preset || draft.providerKey} className="size-4" />
            <span>{draft.mode === "create" ? "添加模型服务商" : `编辑「${draft.name}」`}</span>
          </DialogTitle>
          <DialogDescription>
            {draft.mode === "create"
              ? "选择服务商预设并填入密钥，即可在工作区与个人会话中使用。"
              : "调整连接凭据、可用模型与协议兼容参数，保存后立即生效。"}
          </DialogDescription>
        </DialogHeader>

        <Form className="contents" onSubmit={handleSubmit}>
          <DialogPanel className="space-y-4">
            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(String(v))}>
              <TabsList size="sm" className="w-full justify-start">
                <TabsTab value="connection" className="grow-0 px-3 text-xs">
                  基础配置
                </TabsTab>
                <TabsTab value="models" className="grow-0 gap-1.5 px-3 text-xs">
                  <span>模型列表</span>
                  <span className="py-0.2 rounded bg-background/80 px-1.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                    {draft.models.length}
                  </span>
                </TabsTab>
                <TabsTab value="compat" className="grow-0 gap-1.5 px-3 text-xs">
                  <span>协议兼容</span>
                  {compatBadgeCount > 0 && (
                    <span className="py-0.2 rounded bg-foreground/10 px-1.5 font-mono text-[10px] text-foreground tabular-nums">
                      {compatBadgeCount}
                    </span>
                  )}
                </TabsTab>
              </TabsList>

              {/* TAB 1: CONNECTION */}
              <TabsPanel value="connection" className="space-y-4 pt-2">
                {draft.mode === "create" && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div
                        role="tablist"
                        aria-label="服务商分类"
                        className="inline-flex flex-wrap items-center gap-0.5 rounded-lg bg-muted p-0.5"
                      >
                        {PROVIDER_PRESET_CATEGORIES.map((cat) => {
                          const active = presetCategory === cat.value;
                          return (
                            <button
                              key={cat.value}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => setPresetCategory(cat.value)}
                              className={cn(
                                "rounded-md px-2 py-1 text-[11px] transition-colors",
                                active
                                  ? "bg-background font-medium text-foreground shadow-2xs"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {cat.label}
                            </button>
                          );
                        })}
                      </div>

                      {canCreateWorkspaceProvider ? (
                        <div className="inline-flex rounded-lg bg-muted p-0.5">
                          <button
                            type="button"
                            onClick={() => setDraft((prev) => ({ ...prev, scope: "workspace" }))}
                            className={cn(
                              "rounded-md px-2.5 py-1 text-[11px] transition-colors",
                              draft.scope === "workspace"
                                ? "bg-background font-medium text-foreground shadow-2xs"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            工作区共享
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraft((prev) => ({ ...prev, scope: "user" }))}
                            className={cn(
                              "rounded-md px-2.5 py-1 text-[11px] transition-colors",
                              draft.scope === "user"
                                ? "bg-background font-medium text-foreground shadow-2xs"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            仅个人私有
                          </button>
                        </div>
                      ) : (
                        <Badge variant="info" size="sm">
                          仅个人私有
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {visiblePresets.map((preset) => {
                        const selected = draft.preset === preset.preset;
                        return (
                          <button
                            key={preset.preset}
                            type="button"
                            onClick={() => handleApplyPreset(preset.preset)}
                            className={cn(
                              "flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-colors",
                              selected
                                ? "border-foreground bg-accent font-medium text-foreground"
                                : "border-border/80 bg-background text-foreground/85 hover:bg-accent/50"
                            )}
                          >
                            <ProductBrandIcon hint={preset.brandHint} className="size-4 shrink-0" />
                            <span className="truncate">{preset.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <p className="text-[11.5px] text-muted-foreground">
                      <span className="font-medium text-foreground">{currentPresetMeta.label}</span>
                      {" · "}
                      {currentPresetMeta.description}
                    </p>
                  </div>
                )}

                {/* Primary Key + Default Model */}
                <Field>
                  <div className="flex w-full items-center justify-between gap-2">
                    <FieldLabel>
                      API Key
                      {keyless ? (
                        <span className="ms-1.5 font-normal text-muted-foreground">
                          （本地部署可留空）
                        </span>
                      ) : draft.mode === "edit" ? (
                        <span className="ms-1.5 font-normal text-muted-foreground">
                          （留空则保持原密钥不变）
                        </span>
                      ) : null}
                    </FieldLabel>
                    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      <ShieldCheckIcon
                        aria-hidden="true"
                        className="size-3 shrink-0 text-emerald-600"
                      />
                      AES-256-GCM 加密
                    </span>
                  </div>
                  <div className="relative">
                    <Input
                      type={showApiKey ? "text" : "password"}
                      value={draft.apiKey}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          apiKey: e.target.value,
                          clearApiKey: false,
                        }))
                      }
                      placeholder={
                        draft.mode === "edit"
                          ? draft.hasSavedApiKey
                            ? "输入新的 API Key 以覆盖"
                            : "当前为免密钥，输入可添加 API Key"
                          : currentPresetMeta.apiKeyPlaceholder
                      }
                      className="pe-9 font-mono text-xs"
                      autoComplete="off"
                      required={draft.mode === "create" && !keyless}
                    />
                    <button
                      type="button"
                      aria-label={showApiKey ? "隐藏 API Key" : "显示 API Key"}
                      onClick={() => setShowApiKey((v) => !v)}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showApiKey ? (
                        <EyeOffIcon aria-hidden="true" className="size-3.5" />
                      ) : (
                        <EyeIcon aria-hidden="true" className="size-3.5" />
                      )}
                    </button>
                  </div>
                </Field>

                <Field>
                  <div className="flex w-full items-center justify-between gap-2">
                    <FieldLabel>默认模型</FieldLabel>
                    <button
                      type="button"
                      disabled={discovering || !draft.baseUrl.trim()}
                      onClick={() => void handleDiscoverModels()}
                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                    >
                      {discovering ? (
                        <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
                      ) : (
                        <DownloadCloudIcon aria-hidden="true" className="size-3" />
                      )}
                      从接口拉取模型
                    </button>
                  </div>
                  <Select
                    items={defaultModelSelectItems}
                    value={draft.defaultModelId || draft.models[0]?.id || ""}
                    onValueChange={(value) => {
                      if (value) {
                        setDraft((prev) => ({ ...prev, defaultModelId: value }));
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="选择默认模型" />
                    </SelectTrigger>
                    <SelectPopup>
                      {defaultModelSelectItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  {discoverInfo && (
                    <FieldDescription
                      className={cn(
                        discoverInfo.tone === "error"
                          ? "text-destructive"
                          : "text-emerald-700 dark:text-emerald-300"
                      )}
                    >
                      {discoverInfo.text}
                      {discoveredModels && discoveredModels.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setActiveTab("models")}
                          className="ms-2 underline hover:opacity-80"
                        >
                          查看并导入
                        </button>
                      )}
                    </FieldDescription>
                  )}
                </Field>

                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border px-3.5 py-2.5">
                  <label className="flex items-center gap-2 text-xs text-foreground">
                    <Switch
                      checked={draft.enabled}
                      onCheckedChange={(checked) =>
                        setDraft((prev) => ({
                          ...prev,
                          enabled: checked,
                          isDefault: checked ? prev.isDefault : false,
                        }))
                      }
                    />
                    <span>启用此服务商</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-foreground">
                    <Switch
                      checked={draft.isDefault}
                      disabled={!draft.enabled}
                      onCheckedChange={(checked) =>
                        setDraft((prev) => ({ ...prev, isDefault: checked }))
                      }
                    />
                    <span>
                      {draft.scope === "user" ? "设为个人默认（优先覆盖）" : "设为工作区默认"}
                    </span>
                  </label>
                </div>

                {/* Collapsible Advanced Connection Settings */}
                <Collapsible
                  open={advancedConnectionOpen}
                  onOpenChange={setAdvancedConnectionOpen}
                  className="rounded-xl border border-border/75 bg-muted/20"
                >
                  <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
                    <span>高级连接选项（名称、Base URL 与协议）</span>
                    <ChevronDownIcon
                      aria-hidden="true"
                      className={cn(
                        "size-3.5 transition-transform duration-150",
                        advancedConnectionOpen && "rotate-180"
                      )}
                    />
                  </CollapsibleTrigger>
                  <CollapsiblePanel className="space-y-3 border-t border-border/60 px-3.5 py-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field>
                        <FieldLabel>显示名称</FieldLabel>
                        <Input
                          value={draft.name}
                          onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                          placeholder="例如：DeepSeek / 公司中转"
                          required
                        />
                      </Field>

                      <Field>
                        <FieldLabel>Provider 标识</FieldLabel>
                        <Input
                          value={draft.providerKey}
                          disabled={draft.mode === "edit"}
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, providerKey: e.target.value }))
                          }
                          placeholder="例如：deepseek / my-proxy"
                          className="font-mono text-xs"
                        />
                      </Field>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field>
                        <FieldLabel>API 协议</FieldLabel>
                        <Select
                          items={PROTOCOL_ITEMS}
                          value={draft.api}
                          onValueChange={(value) => {
                            if (value) {
                              setDraft((prev) => ({ ...prev, api: value as ProviderApiProtocol }));
                            }
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="选择协议" />
                          </SelectTrigger>
                          <SelectPopup>
                            {PROTOCOL_ITEMS.map((item) => (
                              <SelectItem key={item.value} value={item.value}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </Field>

                      <Field>
                        <FieldLabel>Base URL</FieldLabel>
                        <Input
                          value={draft.baseUrl}
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, baseUrl: e.target.value }))
                          }
                          placeholder={currentPresetMeta.baseUrl}
                          className="font-mono text-xs"
                          required
                        />
                        {resolvedEndpointPreview && (
                          <FieldDescription className="truncate font-mono text-[11px]">
                            请求端点：{resolvedEndpointPreview}
                          </FieldDescription>
                        )}
                      </Field>
                    </div>
                  </CollapsiblePanel>
                </Collapsible>
              </TabsPanel>

              {/* TAB 2: MODELS */}
              <TabsPanel value="models" className="pt-2">
                <ProviderModelsPanel
                  preset={draft.preset}
                  providerApi={draft.api}
                  models={draft.models}
                  defaultModelId={draft.defaultModelId}
                  discovering={discovering}
                  discoveredModels={discoveredModels}
                  discoverInfo={discoverInfo}
                  testingModelId={testingModelId}
                  onChangeModels={(nextModels, nextDefaultId) =>
                    setDraft((prev) => ({
                      ...prev,
                      models: nextModels,
                      defaultModelId: nextDefaultId ?? prev.defaultModelId,
                    }))
                  }
                  onSelectDefaultModel={(modelId) =>
                    setDraft((prev) => ({ ...prev, defaultModelId: modelId }))
                  }
                  onDiscoverModels={() => void handleDiscoverModels()}
                  onClearDiscovered={() => {
                    setDiscoveredModels(null);
                    setDiscoverInfo(null);
                  }}
                  onTestSingleModel={(modelId) => void runDraftTest({ targetModelId: modelId })}
                />
              </TabsPanel>

              {/* TAB 3: COMPATIBILITY & ADVANCED */}
              <TabsPanel value="compat" className="pt-2">
                <ProviderCompatPanel
                  providerKey={draft.providerKey}
                  name={draft.name}
                  api={draft.api}
                  baseUrl={draft.baseUrl}
                  apiKeyPreview={maskedKeyForPreview}
                  compatProfile={draft.compatProfile}
                  compat={draft.compat}
                  headerRows={draft.headerRows}
                  authHeader={draft.authHeader}
                  extraCompatJson={draft.extraCompatJson}
                  extraCompatError={extraCompatError}
                  models={draft.models}
                  onApplyCompatProfile={handleApplyCompatProfile}
                  onPatchCompat={handlePatchCompat}
                  onResetCompat={handleResetCompat}
                  onChangeHeaderRows={(rows) => setDraft((prev) => ({ ...prev, headerRows: rows }))}
                  onChangeAuthHeader={(checked) =>
                    setDraft((prev) => ({ ...prev, authHeader: checked }))
                  }
                  onChangeExtraCompatJson={(raw) => {
                    setDraft((prev) => ({ ...prev, extraCompatJson: raw }));
                    const { error } = buildMergedCompat(draft.compat, raw);
                    setExtraCompatError(error);
                  }}
                />
              </TabsPanel>
            </Tabs>

            {/* Draft Test Result & Smart Diagnostic Card */}
            {testResult && (
              <div
                role="status"
                className={cn(
                  "space-y-2 rounded-xl border p-3 text-xs",
                  testResult.ok
                    ? "border-emerald-500/35 bg-emerald-500/[0.06] text-emerald-900 dark:text-emerald-200"
                    : "border-destructive/35 bg-destructive/10 text-destructive-foreground"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    {testResult.ok ? (
                      <CheckCircle2Icon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-emerald-600"
                      />
                    ) : (
                      <AlertCircleIcon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-destructive"
                      />
                    )}
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-medium break-all">{testResult.message}</div>
                      {testResult.endpointUrl && (
                        <div className="truncate font-mono text-[10.5px] opacity-75">
                          端点：{testResult.endpointUrl}
                        </div>
                      )}
                    </div>
                  </div>
                  {testResult.httpStatus && (
                    <Badge variant={testResult.ok ? "success" : "error"} size="sm">
                      HTTP {testResult.httpStatus}
                    </Badge>
                  )}
                </div>

                {testResult.compatChecks && testResult.compatChecks.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {testResult.compatChecks.map((chk, idx) => (
                      <span
                        key={`${chk.label}-${idx}`}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px]",
                          chk.ok
                            ? "border-emerald-500/30 bg-background/60"
                            : "border-destructive/30 bg-background/60"
                        )}
                      >
                        {chk.ok ? "✓" : "✕"} {chk.label}
                      </span>
                    ))}
                  </div>
                )}

                {testResult.diagnostic && (
                  <div className="space-y-2 rounded-lg border border-border/60 bg-background/85 p-2.5 text-foreground">
                    <div className="flex items-center gap-1.5 text-[11.5px] font-semibold">
                      <SparklesIcon aria-hidden="true" className="size-3.5 text-amber-600" />
                      <span>智能诊断：{testResult.diagnostic.title}</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {testResult.diagnostic.hint}
                    </p>
                    {(testResult.diagnostic.suggestedCompatPatch ||
                      testResult.diagnostic.suggestedAuthHeader) && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={Boolean(testingMode)}
                          onClick={() => void handleApplyDiagnosticAndRetry()}
                          className="h-7 gap-1.5 text-xs"
                        >
                          <WrenchIcon aria-hidden="true" className="size-3" />
                          一键应用建议兼容修复并重测
                        </Button>
                        {testResult.diagnostic.suggestedCompatPatch && (
                          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                            {JSON.stringify(testResult.diagnostic.suggestedCompatPatch)}
                          </code>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive-foreground"
              >
                {formError}
              </div>
            )}
          </DialogPanel>

          <DialogFooter className="flex-wrap items-center justify-between gap-2 sm:justify-between">
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(testingMode) || submitting}
                onClick={() => void runDraftTest({ deepCheck: false })}
                className="gap-1.5"
              >
                {testingMode === "quick" ? (
                  <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <PlugZapIcon aria-hidden="true" className="size-3.5" />
                )}
                测试连接
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                title="同时验证角色（system/developer）、maxTokens 字段与工具 Schema 兼容性"
                disabled={Boolean(testingMode) || submitting}
                onClick={() => void runDraftTest({ deepCheck: true })}
                className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              >
                {testingMode === "deep" ? (
                  <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <WrenchIcon aria-hidden="true" className="size-3.5" />
                )}
                深度兼容检测
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <DialogClose render={<Button type="button" variant="ghost" />}>取消</DialogClose>
              <Button type="submit" disabled={submitting}>
                {submitting ? "保存中..." : draft.mode === "create" ? "保存并启用" : "保存修改"}
              </Button>
            </div>
          </DialogFooter>
        </Form>
      </DialogPopup>
    </Dialog>
  );
}
