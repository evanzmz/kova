"use client";

import {
  CheckCircle2Icon,
  KeyRoundIcon,
  PlusIcon,
  ShieldCheckIcon,
  XCircleIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { type ReactElement, useMemo, useState } from "react";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  getProviderPreset,
  hasWorkspacePermission,
  PROVIDER_PRESET_CATEGORIES,
  PROVIDER_PRESETS,
  type CreateModelProviderInput,
  type DecisionTestResult,
  type DiscoverProviderModelsInput,
  type DiscoverProviderModelsResult,
  type ModelProviderItem,
  type ProviderPresetCategory,
  type ProviderPresetKey,
  type ProviderTestResult,
  type TestDraftProviderInput,
  type TestWorkspaceDecisionConfigInput,
  type UpdateModelProviderInput,
  type UpdateWorkspaceDecisionConfigInput,
  type WorkspaceDecisionConfigItem,
  type WorkspaceRole,
} from "@kova/protocol";
import { DecisionModelDialog } from "./decision-model-dialog";
import { ProviderCard } from "./provider-card";
import {
  createDraftFromExisting,
  createDraftFromPreset,
  ProviderFormDialog,
  type ProviderDraftForm,
} from "./provider-form-dialog";

interface ModelProvidersSectionProps {
  workspaceId: string;
  currentRole?: WorkspaceRole;
  providers: ModelProviderItem[];
  decisionConfig: WorkspaceDecisionConfigItem | null;
  onCreateProvider: (
    input: CreateModelProviderInput
  ) => Promise<{ ok: boolean; error?: string; provider?: ModelProviderItem }>;
  onUpdateProvider: (
    providerId: string,
    input: UpdateModelProviderInput
  ) => Promise<{ ok: boolean; error?: string; provider?: ModelProviderItem }>;
  onDeleteProvider: (providerId: string) => Promise<{ ok: boolean; error?: string }>;
  onTestProvider: (
    providerId: string,
    modelId?: string,
    options?: { deepCheck?: boolean }
  ) => Promise<{ ok: boolean; result?: ProviderTestResult; error?: string }>;
  onTestDraftProvider: (
    input: TestDraftProviderInput
  ) => Promise<{ ok: boolean; result?: ProviderTestResult; error?: string }>;
  onDiscoverProviderModels: (
    input: DiscoverProviderModelsInput
  ) => Promise<DiscoverProviderModelsResult>;
  onUpdateDecisionConfig: (
    input: UpdateWorkspaceDecisionConfigInput
  ) => Promise<{ ok: boolean; error?: string; config?: WorkspaceDecisionConfigItem }>;
  onTestDecisionConfig: (
    input: TestWorkspaceDecisionConfigInput
  ) => Promise<{ ok: boolean; result?: DecisionTestResult; error?: string }>;
}

export function ModelProvidersSection({
  workspaceId,
  currentRole = "owner",
  providers,
  decisionConfig,
  onCreateProvider,
  onUpdateProvider,
  onDeleteProvider,
  onTestProvider,
  onTestDraftProvider,
  onDiscoverProviderModels,
  onUpdateDecisionConfig,
  onTestDecisionConfig,
}: ModelProvidersSectionProps): ReactElement {
  const canManageWorkspace = hasWorkspacePermission(currentRole, "provider:manage_workspace");
  const canManageDecisionModel = hasWorkspacePermission(currentRole, "decision_model:manage");

  const personalProviders = useMemo(() => providers.filter((p) => p.scope === "user"), [providers]);
  const workspaceProviders = useMemo(
    () => providers.filter((p) => p.scope !== "user"),
    [providers]
  );

  const [dialogState, setDialogState] = useState<{
    open: boolean;
    key: number;
    draft: ProviderDraftForm;
  }>(() => ({
    open: false,
    key: 0,
    draft: createDraftFromPreset(
      PROVIDER_PRESETS[0],
      providers.length === 0,
      hasWorkspacePermission(currentRole, "provider:manage_workspace") ? "workspace" : "user"
    ),
  }));

  const [decisionDialog, setDecisionDialog] = useState<{ open: boolean; key: number }>({
    open: false,
    key: 0,
  });
  const [presetCategory, setPresetCategory] = useState<"all" | ProviderPresetCategory>("all");
  const [testingState, setTestingState] = useState<{
    providerId: string;
    modelId?: string;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ModelProviderItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [inlineNotice, setInlineNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const activeDefault = useMemo(() => {
    const personalEnabled = personalProviders.filter((p) => p.enabled && p.models.length > 0);
    const workspaceEnabled = workspaceProviders.filter((p) => p.enabled && p.models.length > 0);
    const chosen =
      personalEnabled.find((p) => p.isDefault) ??
      workspaceEnabled.find((p) => p.isDefault) ??
      personalEnabled[0] ??
      workspaceEnabled[0] ??
      null;
    if (!chosen) return null;
    const model =
      chosen.models.find((m) => m.id === chosen.defaultModelId) ?? chosen.models[0] ?? null;
    return { provider: chosen, model };
  }, [personalProviders, workspaceProviders]);

  const editableProvidersForDefault = canManageWorkspace ? providers : personalProviders;

  const quickDefaultSelectItems = useMemo(() => {
    const items: { value: string; label: string; providerId: string; modelId: string }[] = [];
    for (const provider of editableProvidersForDefault) {
      if (!provider.enabled) continue;
      for (const model of provider.models) {
        items.push({
          value: `${provider.id}::${model.id}`,
          label: `${provider.scope === "user" ? "[个人] " : ""}${provider.name} / ${model.id}`,
          providerId: provider.id,
          modelId: model.id,
        });
      }
    }
    return items;
  }, [editableProvidersForDefault]);

  const activeDefaultSelectValue = activeDefault?.model
    ? `${activeDefault.provider.id}::${activeDefault.model.id}`
    : "";

  const configuredCountByPreset = useMemo(() => {
    const counts = new Map<ProviderPresetKey, number>();
    for (const p of providers) {
      counts.set(p.preset, (counts.get(p.preset) ?? 0) + 1);
    }
    return counts;
  }, [providers]);

  const visiblePresets = useMemo(
    () =>
      presetCategory === "all"
        ? PROVIDER_PRESETS
        : PROVIDER_PRESETS.filter((p) => p.category === presetCategory),
    [presetCategory]
  );

  const openCreateDialog = (presetKey: ProviderPresetKey = "deepseek"): void => {
    const template = getProviderPreset(presetKey);
    const targetScope = canManageWorkspace ? "workspace" : "user";
    const scopedExisting = targetScope === "user" ? personalProviders : workspaceProviders;
    const hasEnabled = scopedExisting.some((p) => p.enabled);
    setDialogState((prev) => ({
      open: true,
      key: prev.key + 1,
      draft: createDraftFromPreset(template, !hasEnabled, targetScope),
    }));
  };

  const openEditDialog = (provider: ModelProviderItem): void => {
    setDialogState((prev) => ({
      open: true,
      key: prev.key + 1,
      draft: createDraftFromExisting(provider),
    }));
  };

  const handleTest = async (provider: ModelProviderItem, modelId?: string): Promise<void> => {
    if (testingState) return;
    setTestingState({ providerId: provider.id, modelId });
    setInlineNotice(null);
    try {
      const targetModelId = modelId ?? provider.defaultModelId ?? provider.models[0]?.id;
      const res = await onTestProvider(provider.id, targetModelId);
      if (res.ok && res.result) {
        setInlineNotice({ tone: "ok", text: `「${provider.name}」${res.result.message}` });
      } else {
        const diagHint = res.result?.diagnostic
          ? `（建议：${res.result.diagnostic.title}，可点击编辑在「兼容性与高级」中调整）`
          : "";
        setInlineNotice({
          tone: "error",
          text: `「${provider.name}」测试失败：${res.error ?? res.result?.message ?? "未知错误"}${diagHint}`,
        });
      }
    } finally {
      setTestingState(null);
    }
  };

  const handleToggleEnabled = async (
    provider: ModelProviderItem,
    nextEnabled: boolean
  ): Promise<void> => {
    setBusyId(provider.id);
    try {
      await onUpdateProvider(provider.id, { enabled: nextEnabled });
    } finally {
      setBusyId(null);
    }
  };

  const handleSetDefault = async (provider: ModelProviderItem, modelId?: string): Promise<void> => {
    setBusyId(provider.id);
    try {
      const res = await onUpdateProvider(provider.id, {
        enabled: true,
        isDefault: true,
        ...(modelId ? { defaultModelId: modelId } : {}),
      });
      if (res.ok) {
        setInlineNotice({
          tone: "ok",
          text: `已将工作区默认模型切换为 ${provider.name} / ${modelId ?? provider.defaultModelId ?? provider.models[0]?.id ?? ""}`,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickSwitchDefault = async (combinedValue: string | null): Promise<void> => {
    if (!combinedValue) return;
    const target = quickDefaultSelectItems.find((item) => item.value === combinedValue);
    if (!target) return;
    const provider = providers.find((p) => p.id === target.providerId);
    if (!provider) return;
    await handleSetDefault(provider, target.modelId);
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const targetName = deleteTarget.name;
      const res = await onDeleteProvider(deleteTarget.id);
      if (res.ok) {
        setInlineNotice({ tone: "ok", text: `已删除服务商「${targetName}」。` });
        setDeleteTarget(null);
      } else {
        setInlineNotice({ tone: "error", text: res.error ?? "删除失败" });
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-foreground">模型服务商</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            基于 Pi
            兼容协议管理工作区的官方服务商、国产厂商、聚合中转站与本地推理引擎（自动同步至租户隔离的{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
              /kova/user/.pi-agent/models.json
            </code>
            ）。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canManageDecisionModel && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDecisionDialog((prev) => ({ open: true, key: prev.key + 1 }))}
              className="gap-1.5"
            >
              <ZapIcon
                aria-hidden="true"
                className="size-3.5 text-violet-600 dark:text-violet-300"
              />
              <span>决策模型</span>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {decisionConfig?.mode === "system_one" ? "System One" : "文本"}
              </span>
            </Button>
          )}
          <Button type="button" size="sm" onClick={() => openCreateDialog("deepseek")}>
            <PlusIcon aria-hidden="true" className="size-3.5" />
            {canManageWorkspace ? "添加服务商" : "添加个人服务商"}
          </Button>
        </div>
      </div>

      {inlineNotice && (
        <div
          role="status"
          className={cn(
            "flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs",
            inlineNotice.tone === "ok"
              ? "border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-800 dark:text-emerald-200"
              : "border-destructive/30 bg-destructive/10 text-destructive-foreground"
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            {inlineNotice.tone === "ok" ? (
              <CheckCircle2Icon aria-hidden="true" className="size-4 shrink-0 text-emerald-600" />
            ) : (
              <XCircleIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
            )}
            <span className="truncate">{inlineNotice.text}</span>
          </div>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setInlineNotice(null)}
            className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      )}

      {/* Active Workspace Default Model Card with Direct Quick Switcher */}
      <div className="rounded-2xl border bg-card/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border bg-background">
              {activeDefault ? (
                <ProductBrandIcon
                  hint={activeDefault.provider.preset || activeDefault.provider.providerKey}
                  className="size-5"
                />
              ) : (
                <KeyRoundIcon aria-hidden="true" className="size-4 text-muted-foreground" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {activeDefault?.provider.scope === "user"
                    ? "当前生效默认模型（个人优先）"
                    : "当前生效默认模型（工作区默认）"}
                </span>
                {activeDefault ? (
                  <Badge variant="success" size="sm">
                    已就绪
                  </Badge>
                ) : (
                  <Badge variant="warning" size="sm">
                    未配置
                  </Badge>
                )}
              </div>
              {activeDefault ? (
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm font-semibold text-foreground">
                  <span>{activeDefault.provider.name}</span>
                  <span className="text-muted-foreground">/</span>
                  <span className="font-mono text-xs font-medium">
                    {activeDefault.model?.id ?? "未选择"}
                  </span>
                </div>
              ) : (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  请从下方选择一个预设或自定义兼容接口完成接入，Kova
                  秘书、群聊与云端任务会话将自动使用此处默认模型。
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {quickDefaultSelectItems.length > 1 && (
              <div className="w-60">
                <Select
                  items={quickDefaultSelectItems.map((i) => ({ value: i.value, label: i.label }))}
                  value={activeDefaultSelectValue}
                  disabled={Boolean(busyId)}
                  onValueChange={(val) => void handleQuickSwitchDefault(val)}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="快速切换默认模型" />
                  </SelectTrigger>
                  <SelectPopup>
                    {quickDefaultSelectItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            )}
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <ShieldCheckIcon aria-hidden="true" className="size-3.5 text-emerald-600" />
              <span>AES-256-GCM 加密</span>
            </div>
          </div>
        </div>
      </div>

      {/* Personal Model Providers (always editable by the signed-in user) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            我的个人模型服务商 ({personalProviders.length})
          </h3>
          <span className="text-[11px] text-muted-foreground">
            个人默认模型优先于工作区默认；未配置时自动回退工作区模型
          </span>
        </div>

        {personalProviders.length === 0 ? (
          <div className="rounded-2xl border border-dashed bg-muted/15 px-5 py-5 text-xs text-muted-foreground">
            尚未添加个人私有服务商。你可以使用下方预设快速添加自己的 API Key（仅自己可见可用）。
          </div>
        ) : (
          <div className="space-y-3">
            {personalProviders.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                canManage
                isTesting={testingState?.providerId === provider.id}
                testingModelId={
                  testingState?.providerId === provider.id ? (testingState.modelId ?? null) : null
                }
                isBusy={busyId === provider.id}
                onTest={(p, mId) => void handleTest(p, mId)}
                onSetDefault={(p, mId) => void handleSetDefault(p, mId)}
                onEdit={openEditDialog}
                onRequestDelete={setDeleteTarget}
                onToggleEnabled={(p, enabled) => void handleToggleEnabled(p, enabled)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Workspace Shared Providers List */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          工作区模型清单 ({workspaceProviders.length})
        </h3>

        {workspaceProviders.length === 0 ? (
          <div className="rounded-2xl border border-dashed bg-muted/15 px-6 py-8 text-center">
            <div className="mx-auto mb-2.5 flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <KeyRoundIcon aria-hidden="true" className="size-5" />
            </div>
            <p className="text-sm font-medium text-foreground">
              {canManageWorkspace
                ? "工作区尚未添加任何公共模型服务商"
                : "工作区暂无已启用的公共模型"}
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
              {canManageWorkspace
                ? "点击下方任意预设即可预填厂商兼容参数，支持一键从接口拉取模型与即时诊断测试。"
                : "你仍可在上方添加个人模型服务商用于对话与任务执行。"}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {workspaceProviders.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                canManage={canManageWorkspace}
                isTesting={testingState?.providerId === provider.id}
                testingModelId={
                  testingState?.providerId === provider.id ? (testingState.modelId ?? null) : null
                }
                isBusy={busyId === provider.id}
                onTest={(p, mId) => void handleTest(p, mId)}
                onSetDefault={(p, mId) => void handleSetDefault(p, mId)}
                onEdit={openEditDialog}
                onRequestDelete={setDeleteTarget}
                onToggleEnabled={(p, enabled) => void handleToggleEnabled(p, enabled)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Categorized Quick Presets Section */}
      <div className="space-y-3 pt-2">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              快速添加服务商预设
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              内置 Pi 厂商兼容模板，自动预填 Base URL、思考协议、视觉能力与常用模型。
            </p>
          </div>

          <div
            role="tablist"
            aria-label="服务商预设分类"
            className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-muted p-0.5"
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
                    "rounded-md px-2.5 py-1 text-[11.5px] transition-colors",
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
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {visiblePresets.map((template) => {
            const addedCount = configuredCountByPreset.get(template.preset) ?? 0;
            return (
              <button
                key={template.preset}
                type="button"
                onClick={() => openCreateDialog(template.preset)}
                className="group flex items-start gap-3 rounded-xl border border-border/80 bg-card/50 p-3 text-left transition-all hover:border-foreground/25 hover:bg-accent/40"
              >
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background">
                  <ProductBrandIcon hint={template.brandHint} className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-foreground">
                      {template.label}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {addedCount > 0 && (
                        <Badge variant="success" size="sm">
                          已配 {addedCount}
                        </Badge>
                      )}
                      {template.requiresApiKey === false && addedCount === 0 && (
                        <Badge variant="outline" size="sm">
                          免密钥
                        </Badge>
                      )}
                      <PlusIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover:opacity-100"
                      />
                    </div>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                    {template.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <ProviderFormDialog
        key={dialogState.key}
        open={dialogState.open}
        onOpenChange={(open) => setDialogState((prev) => ({ ...prev, open }))}
        workspaceId={workspaceId}
        canCreateWorkspaceProvider={canManageWorkspace}
        initialDraft={dialogState.draft}
        onCreateProvider={onCreateProvider}
        onUpdateProvider={onUpdateProvider}
        onTestDraftProvider={onTestDraftProvider}
        onDiscoverProviderModels={onDiscoverProviderModels}
        onSaved={(message) => setInlineNotice({ tone: "ok", text: message })}
      />

      {canManageDecisionModel && (
        <DecisionModelDialog
          key={`${workspaceId}:${decisionDialog.key}:${decisionConfig?.updatedAt ?? "default"}`}
          open={decisionDialog.open}
          onOpenChange={(open) => setDecisionDialog((prev) => ({ ...prev, open }))}
          workspaceId={workspaceId}
          providers={providers}
          config={decisionConfig}
          onSaveConfig={onUpdateDecisionConfig}
          onTestConfig={onTestDecisionConfig}
          onSaved={(message) => setInlineNotice({ tone: "ok", text: message })}
        />
      )}

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>删除模型服务商</AlertDialogTitle>
            <AlertDialogDescription>
              确定要删除「{deleteTarget?.name}」及其加密保存的 API Key
              吗？删除后正在使用该服务商的会话需要切换到其他已配置服务商。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="ghost" />}>
              取消
            </AlertDialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? "删除中..." : "确认删除"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
