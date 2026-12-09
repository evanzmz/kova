"use client";

import { AlertCircleIcon, FileIcon, Loader2Icon, UploadIcon, XIcon } from "lucide-react";
import { type ReactElement, useMemo, useRef, useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Composer,
  ComposerInput,
  ComposerItem,
  ComposerList,
  ComposerPopup,
  type ComposerTrigger,
  type ComposerValue,
  getComposerText,
} from "@/components/ui/composer";
import { formatFileSize } from "@/lib/file-upload";
import { cn } from "@/lib/utils";
import type { AgentRuntimeItem } from "@/types/workbench";
import type {
  ContextUsageSnapshot,
  ExecutionSurface,
  MessageAttachment,
  ModelProviderItem,
  SessionExecutionPreferences,
} from "@kova/protocol";
import { PromptBarInnerToolbar } from "./prompt-toolbar";
import { usePromptAttachments } from "./use-prompt-attachments";

export interface AgentPromptBarProps {
  surface: ExecutionSurface;
  workspaceId?: string;
  uploadContext?: {
    roomId?: string;
    taskId?: string;
    sessionId?: string;
  };
  placeholder: string;
  draft: ComposerValue;
  onDraftChange: (value: ComposerValue) => void;
  onSend: (
    text: string,
    composerValue: ComposerValue,
    attachments: MessageAttachment[]
  ) => void | Promise<void>;
  isBusy: boolean;
  allowSendWhileBusy?: boolean;
  onAbort: () => void;
  providers: ModelProviderItem[];
  prefs?: SessionExecutionPreferences;
  enabledWorkspaceConnectorIds?: string[];
  contextUsage?: ContextUsageSnapshot | null;
  /** Optional `@` triggers (e.g. room members in group chats). */
  extraTriggers?: readonly ComposerTrigger[];
  /** Whether to show the model / thinking selector in the bottom toolbar (defaults to false for group chat `room`). */
  showModelSelector?: boolean;
  /** Local CLI runtime override indicator for Task Sessions targeting local bridged CLI. */
  localRuntimeLabel?: string | null;
  localRuntimeBrandHint?: string | null;
  localRuntime?: AgentRuntimeItem;
  onSelectModelAndThinking?: (patch: Partial<SessionExecutionPreferences>) => void;
  onToggleConnector: (connectorId: string, enabled: boolean) => void;
  onRunPiCommand: (
    command: "compact" | "session",
    customInstructions?: string
  ) => void | Promise<void>;
  onResetSession?: () => void | Promise<void>;
  onOpenSettings: (section: "providers" | "connectors") => void;
}

export function AgentPromptBar({
  surface,
  workspaceId,
  uploadContext,
  placeholder,
  draft,
  onDraftChange,
  onSend,
  isBusy,
  allowSendWhileBusy = false,
  onAbort,
  providers,
  prefs,
  enabledWorkspaceConnectorIds,
  contextUsage,
  extraTriggers,
  showModelSelector,
  localRuntimeLabel,
  localRuntimeBrandHint,
  localRuntime,
  onSelectModelAndThinking,
  onToggleConnector,
  onRunPiCommand,
  onOpenSettings,
}: AgentPromptBarProps): ReactElement {
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const shouldShowModelSelector = showModelSelector ?? surface !== "room";
  const isLocalRuntime = Boolean(localRuntimeLabel);
  const hasEnabledProvider = providers.some((p) => p.enabled && p.models.length > 0);
  const inputBlocked = shouldShowModelSelector && !isLocalRuntime && !hasEnabledProvider;

  const {
    canAttach,
    pendingUploads,
    readyAttachments,
    uploadingAttachments,
    isDraggingFiles,
    removePendingUpload,
    clearPendingUploads,
    handleFileInputChange,
    handlePasteCapture,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  } = usePromptAttachments({
    workspaceId,
    uploadContext: {
      ...uploadContext,
      visibilityScope: surface === "room" ? "workspace" : "personal",
    },
    disabled: inputBlocked,
    isBusy,
    allowSendWhileBusy,
  });

  const triggers = useMemo<readonly ComposerTrigger[]>(() => {
    return extraTriggers && extraTriggers.length > 0 ? extraTriggers : [];
  }, [extraTriggers]);

  const handleSubmit = (value: ComposerValue): void => {
    if ((isBusy && !allowSendWhileBusy) || inputBlocked || uploadingAttachments) return;
    const text = getComposerText(value).trim();
    if (!text && readyAttachments.length === 0) return;

    const attachmentsToSend = [...readyAttachments];
    onDraftChange([]);
    clearPendingUploads();
    void onSend(text, value, attachmentsToSend);
  };

  return (
    <div
      className="relative"
      onPasteCapture={handlePasteCapture}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />

      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-foreground/40 bg-background/90 backdrop-blur-[2px]">
          <div className="flex items-center gap-2 text-xs font-medium text-foreground">
            <UploadIcon aria-hidden="true" className="size-4" />
            <span>松开即可上传图片或文档到工作区</span>
          </div>
        </div>
      )}

      <Composer
        layout="stacked"
        value={draft}
        onValueChange={onDraftChange}
        onSubmit={handleSubmit}
        triggers={triggers}
        submitOnEnter="desktop"
        disabled={(isBusy && !allowSendWhileBusy) || inputBlocked}
        className={cn(
          "rounded-2xl border-border/90 bg-card/90 px-1.5 pt-1.5 pb-2 shadow-[0_2px_10px_rgba(0,0,0,0.03)] [--composer-max-rows:7] [--composer-min-rows:1] [--composer-radius:1rem] md:[--composer-min-rows:2]",
          isDraggingFiles && "ring-2 ring-foreground/20"
        )}
      >
        {pendingUploads.length > 0 && (
          <div className="flex flex-wrap gap-2 px-2 pt-1 pb-1.5">
            {pendingUploads.map((item) => (
              <div
                key={item.localId}
                className={cn(
                  "group relative flex max-w-[230px] items-center gap-2 rounded-xl border px-2 py-1.5 text-xs",
                  item.status === "error"
                    ? "border-destructive/40 bg-destructive/5 text-destructive"
                    : "border-border/80 bg-background"
                )}
              >
                {item.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.previewUrl}
                    alt={item.filename}
                    className="size-8 shrink-0 rounded-md border object-cover"
                  />
                ) : (
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted/70 text-muted-foreground">
                    <FileIcon aria-hidden="true" className="size-4" />
                  </span>
                )}

                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-foreground">{item.filename}</p>
                  <p className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                    {item.status === "uploading" ? (
                      <>
                        <Loader2Icon aria-hidden="true" className="size-2.5 animate-spin" />
                        <span>上传中…</span>
                      </>
                    ) : item.status === "error" ? (
                      <>
                        <AlertCircleIcon aria-hidden="true" className="size-2.5 text-destructive" />
                        <span className="truncate text-destructive">
                          {item.error ?? "上传失败"}
                        </span>
                      </>
                    ) : (
                      <span className="tabular-nums">{formatFileSize(item.size)}</span>
                    )}
                  </p>
                </div>

                <button
                  type="button"
                  aria-label={`移除 ${item.filename}`}
                  onClick={() => removePendingUpload(item.localId)}
                  className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <XIcon aria-hidden="true" className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <ComposerInput
          placeholder={
            inputBlocked ? "请先在左下角「设置 → 模型服务商」添加并启用模型服务商…" : placeholder
          }
          className="text-sm leading-relaxed"
        />

        {triggers.length > 0 && (
          <ComposerPopup side="top" align="start" className="max-w-lg rounded-xl">
            <ComposerList>
              {(item) => (
                <ComposerItem key={item.id} value={item}>
                  {item.icon ? (
                    item.icon
                  ) : (
                    <Avatar aria-hidden="true" className="size-5">
                      <AvatarFallback className="bg-muted text-[10px] font-semibold">
                        {item.kind === "agent" ? "AI" : item.label.slice(0, 1).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                  )}
                  <span className="font-medium">@{item.label}</span>
                  {item.description && (
                    <span className="ms-auto truncate text-xs text-muted-foreground">
                      {item.description}
                    </span>
                  )}
                </ComposerItem>
              )}
            </ComposerList>
          </ComposerPopup>
        )}

        <PromptBarInnerToolbar
          surface={surface}
          isBusy={isBusy}
          allowSendWhileBusy={allowSendWhileBusy}
          disabled={inputBlocked}
          canAttach={canAttach}
          uploadingAttachments={uploadingAttachments}
          hasReadyAttachments={readyAttachments.length > 0}
          onTriggerFilePicker={() => fileInputRef.current?.click()}
          onSubmitWithAttachments={() => handleSubmit(draft)}
          onAbort={onAbort}
          providers={providers}
          prefs={prefs}
          enabledWorkspaceConnectorIds={enabledWorkspaceConnectorIds}
          contextUsage={contextUsage}
          showModelSelector={shouldShowModelSelector}
          localRuntimeLabel={localRuntimeLabel}
          localRuntimeBrandHint={localRuntimeBrandHint}
          localRuntime={localRuntime}
          plusMenuOpen={plusMenuOpen}
          setPlusMenuOpen={setPlusMenuOpen}
          modelMenuOpen={modelMenuOpen}
          setModelMenuOpen={setModelMenuOpen}
          onSelectModelAndThinking={onSelectModelAndThinking}
          onToggleConnector={onToggleConnector}
          onRunSessionCommand={() => void onRunPiCommand("session")}
          onOpenSettings={onOpenSettings}
        />
      </Composer>
    </div>
  );
}
