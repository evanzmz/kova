"use client";

import {
  AlertCircleIcon,
  BotIcon,
  EllipsisIcon,
  LaptopIcon,
  RotateCcwIcon,
  SettingsIcon,
  Share2Icon,
  Trash2Icon,
} from "lucide-react";
import { Fragment, type ReactElement, useEffect, useState } from "react";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { ChatDatePill } from "@/components/chat/chat-date-pill";
import { ChatMessage } from "@/components/chat/chat-message";
import { ChatMessageText } from "@/components/chat/chat-message-text";
import { ChatExecutionTrace } from "@/components/chat/chat-execution-trace";
import { ChatResponseActions } from "@/components/chat/chat-response-actions";
import { ChatTypingIndicator } from "@/components/chat/chat-typing-indicator";
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll";
import { getLocalCliBrandHint, hasWorkspacePermission, type WorkspaceRole } from "@kova/protocol";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { MarkdownContent } from "@/components/shared/markdown-content";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ComposerValue } from "@/components/ui/composer";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { MessageAttachments } from "@/features/files/message-attachments";
import { AgentPromptBar } from "@/features/prompt-bar/agent-prompt-bar";
import { PromptStatusBanners } from "@/features/prompt-bar/prompt-status-banners";
import { formatDatePillLabel, formatMessageTime, getDayKey } from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import type { StreamingDraftState } from "@/stores/workbench-store";
import type {
  ContextUsageSnapshot,
  MessageAttachment,
  ModelProviderItem,
  SessionExecutionPreferences,
  ThinkingLevel,
} from "@kova/protocol";
import type {
  AgentChatMessageItem,
  AgentRuntimeItem,
  CustomAgentItem,
  RuntimeMachineItem,
  SettingsSection,
  Workspace,
} from "@/types/workbench";

function getToneClasses(tone?: CustomAgentItem["avatarTone"]): string {
  switch (tone) {
    case "blue":
      return "bg-blue-600 text-white";
    case "emerald":
      return "bg-emerald-600 text-white";
    case "amber":
      return "bg-amber-600 text-white";
    case "neutral":
      return "bg-foreground text-background";
    case "violet":
    default:
      return "bg-violet-600 text-white";
  }
}

function resolveRuntimeBrandHint(provider: AgentRuntimeItem["provider"]): string | null {
  return getLocalCliBrandHint(provider);
}

interface AgentChatPanelProps {
  workspace: Workspace;
  currentUserId?: string;
  currentRole?: WorkspaceRole;
  targetKey: string;
  targetKind: "custom" | "runtime";
  customAgent?: CustomAgentItem;
  runtime?: AgentRuntimeItem;
  machine?: RuntimeMachineItem;
  messages: AgentChatMessageItem[];
  streaming: StreamingDraftState | null;
  errorBanner: string | null;
  commandNotice: { tone: "info" | "error"; text: string } | null;
  providers: ModelProviderItem[];
  prefs?: SessionExecutionPreferences;
  enabledWorkspaceConnectorIds?: string[];
  contextUsage?: ContextUsageSnapshot | null;
  draft: ComposerValue;
  onDraftChange: (value: ComposerValue) => void;
  onSelectModelAndThinking: (patch: {
    providerId: string | null;
    modelId: string | null;
    thinkingLevel?: ThinkingLevel;
  }) => void;
  onToggleConnector: (connectorId: string, enabled: boolean) => void;
  onRunPiCommand: (
    command: "compact" | "session",
    customInstructions?: string
  ) => void | Promise<void>;
  onDismissNotice: () => void;
  onSendMessage: (content: string, attachmentFileIds?: string[]) => Promise<void>;
  onAbortStreaming: () => void;
  onResetConversation: () => Promise<void>;
  onDeleteCustomAgent?: () => Promise<void>;
  onRequestAgentShare?: (agentId: string) => Promise<{ ok: boolean; error?: string }>;
  onUnshareAgent?: (agentId: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenSettingsTab: (section?: SettingsSection) => void;
}

export function AgentChatPanel({
  workspace,
  currentUserId,
  currentRole = "owner",
  targetKey,
  targetKind,
  customAgent,
  runtime,
  machine,
  messages,
  streaming,
  errorBanner,
  commandNotice,
  providers,
  prefs,
  enabledWorkspaceConnectorIds,
  contextUsage,
  draft,
  onDraftChange,
  onSelectModelAndThinking,
  onToggleConnector,
  onRunPiCommand,
  onDismissNotice,
  onSendMessage,
  onAbortStreaming,
  onResetConversation,
  onDeleteCustomAgent,
  onRequestAgentShare,
  onUnshareAgent,
  onOpenSettingsTab,
}: AgentChatPanelProps): ReactElement {
  const [resetting, setResetting] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  const isLocalRuntime = targetKind === "runtime";
  const isCustomCreator = Boolean(
    !isLocalRuntime && customAgent && currentUserId && customAgent.createdByUserId === currentUserId
  );
  const canManageCustomAgent = Boolean(
    !isLocalRuntime &&
    customAgent &&
    (isCustomCreator || hasWorkspacePermission(currentRole, "agent:manage_any"))
  );
  const canRequestShare = Boolean(
    isCustomCreator &&
    customAgent &&
    onRequestAgentShare &&
    (customAgent.shareStatus === "private" || customAgent.shareStatus === "rejected")
  );
  const canUnshare = Boolean(
    customAgent &&
    onUnshareAgent &&
    (isCustomCreator || hasWorkspacePermission(currentRole, "agent:review_share")) &&
    (customAgent.shareStatus === "approved" || customAgent.shareStatus === "pending")
  );
  const isLocalOnline = isLocalRuntime
    ? machine?.status === "online" && runtime?.status === "online"
    : true;
  const hasConfiguredProvider =
    isLocalRuntime || providers.some((p) => p.enabled && p.models.length > 0);
  const isBusy = Boolean(streaming);

  const displayName = isLocalRuntime
    ? (runtime?.displayName ?? "本地智能体")
    : (customAgent?.name ?? "自定义智能体");
  const avatarText = isLocalRuntime
    ? (runtime?.displayName.slice(0, 2) ?? "LI")
    : (customAgent?.avatarText ?? "AI");
  const brandHint = isLocalRuntime && runtime ? resolveRuntimeBrandHint(runtime.provider) : null;
  const localLabel =
    isLocalRuntime && runtime
      ? `${runtime.displayName}${machine ? ` · ${machine.name}` : ""}`
      : null;

  const layoutKey = `${targetKey}:${messages.length}:${streaming?.content.length ?? 0}:${streaming?.thinking?.length ?? 0}:${streaming?.toolCalls.length ?? 0}`;
  const scroll = useChatScroll({
    itemCount: messages.length + (streaming ? 1 : 0),
    layoutKey,
  });

  useEffect(() => {
    scroll.resetScroll(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  const handleReset = async (): Promise<void> => {
    if (isBusy || resetting) return;
    setResetting(true);
    try {
      await onResetConversation();
    } finally {
      setResetting(false);
    }
  };

  return (
    <section
      aria-label={`${displayName} 对话`}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Header */}
      <header className="border-b/50 flex h-11 shrink-0 items-center justify-between gap-3 px-5">
        <div className="flex min-w-0 items-center gap-2">
          {isLocalRuntime ? (
            <span className="flex size-5 shrink-0 items-center justify-center rounded-md border bg-background">
              <ProductBrandIcon hint={brandHint} className="size-3.5" />
            </span>
          ) : (
            <span
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold",
                getToneClasses(customAgent?.avatarTone)
              )}
            >
              {avatarText.slice(0, 1)}
            </span>
          )}
          <h1 className="truncate text-sm font-medium text-foreground">{displayName}</h1>

          {isLocalRuntime ? (
            <Badge
              variant="outline"
              className="h-5 gap-1.5 px-2 text-[10.5px] font-normal text-muted-foreground"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  isLocalOnline ? "bg-emerald-500" : "bg-muted-foreground/45"
                )}
              />
              <LaptopIcon aria-hidden="true" className="size-3" />
              <span>{machine?.name ?? "本地节点"}</span>
              <span>{isLocalOnline ? "在线" : "离线"}</span>
            </Badge>
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              {customAgent?.role && (
                <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                  {customAgent.role}
                </span>
              )}
              {customAgent?.shareStatus && (
                <Badge
                  variant={
                    customAgent.shareStatus === "approved"
                      ? "success"
                      : customAgent.shareStatus === "pending"
                        ? "warning"
                        : customAgent.shareStatus === "rejected"
                          ? "destructive"
                          : "outline"
                  }
                  className="h-5 px-1.5 text-[10.5px] font-normal"
                  title={customAgent.shareRejectReason}
                >
                  {customAgent.shareStatus === "approved"
                    ? "已共享"
                    : customAgent.shareStatus === "pending"
                      ? "待管理员审批"
                      : customAgent.shareStatus === "rejected"
                        ? "分享被拒绝"
                        : "仅自己可用"}
                </Badge>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {shareNotice && (
            <span className="hidden text-[11px] text-muted-foreground md:inline">
              {shareNotice}
            </span>
          )}
          {canRequestShare && customAgent && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={shareBusy}
              onClick={() => {
                setShareBusy(true);
                setShareNotice(null);
                void onRequestAgentShare?.(customAgent.id).then((res) => {
                  setShareBusy(false);
                  setShareNotice(res.ok ? "已提交分享申请" : (res.error ?? "申请失败"));
                });
              }}
              className="h-7 gap-1 px-2 text-xs"
            >
              <Share2Icon aria-hidden="true" className="size-3" />
              <span>申请分享</span>
            </Button>
          )}
          {messages.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="清空对话"
              title="清空对话并重置上下文"
              disabled={isBusy || resetting}
              onClick={() => void handleReset()}
              className="size-7 text-muted-foreground hover:text-foreground"
            >
              <RotateCcwIcon
                aria-hidden="true"
                className={cn("size-3.5", resetting && "animate-spin")}
              />
            </Button>
          )}

          {!isLocalRuntime &&
            customAgent &&
            (canUnshare || (canManageCustomAgent && onDeleteCustomAgent)) && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="智能体操作"
                      className="size-7 text-muted-foreground hover:text-foreground"
                    />
                  }
                >
                  <EllipsisIcon aria-hidden="true" className="size-3.5" />
                </MenuTrigger>
                <MenuPopup align="end" className="w-40">
                  {canUnshare && (
                    <MenuItem
                      closeOnClick
                      disabled={shareBusy}
                      onClick={() => {
                        setShareBusy(true);
                        void onUnshareAgent?.(customAgent.id).then((res) => {
                          setShareBusy(false);
                          if (!res.ok) setShareNotice(res.error ?? "操作失败");
                        });
                      }}
                    >
                      <Share2Icon aria-hidden="true" className="size-3.5" />
                      {customAgent.shareStatus === "pending" ? "撤回分享申请" : "转为仅自己可用"}
                    </MenuItem>
                  )}
                  {canManageCustomAgent && onDeleteCustomAgent && (
                    <MenuItem
                      closeOnClick
                      variant="destructive"
                      onClick={() => void onDeleteCustomAgent()}
                    >
                      <Trash2Icon aria-hidden="true" className="size-3.5" />
                      删除智能体
                    </MenuItem>
                  )}
                </MenuPopup>
              </Menu>
            )}
        </div>
      </header>

      {/* Main Centered Conversation Feed */}
      <ChatConversation
        scroll={scroll}
        label={`${displayName} 对话记录`}
        jumpLabel="跳到最新消息"
        contentClassName="px-5 pb-6"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col pt-4">
          {!isLocalRuntime && !hasConfiguredProvider && (
            <div className="my-8 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-5">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <AlertCircleIcon aria-hidden="true" className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold text-foreground">尚未配置模型服务商</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    请先在设置页添加并启用至少一个模型服务商，即可开始与「{displayName}」对话。
                  </p>
                  <div className="mt-3.5">
                    <Button type="button" size="sm" onClick={() => onOpenSettingsTab("providers")}>
                      <SettingsIcon aria-hidden="true" className="size-3.5" />
                      前往配置模型服务商
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {isLocalRuntime && !isLocalOnline && (
            <div className="my-6 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-4">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <AlertCircleIcon aria-hidden="true" className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold text-foreground">本地桥接节点当前离线</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    「{machine?.name ?? "本地机器"}」尚未在线，请先在终端启动{" "}
                    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                      @kova/runtime
                    </code>{" "}
                    或前往设置查看连接状态。
                  </p>
                  <div className="mt-3">
                    <Button type="button" size="sm" onClick={() => onOpenSettingsTab("runtimes")}>
                      <SettingsIcon aria-hidden="true" className="size-3.5" />
                      查看运行时状态
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {messages.length === 0 && !streaming && hasConfiguredProvider && isLocalOnline && (
            <div className="flex flex-col items-center py-14 text-center">
              <div
                className={cn(
                  "mb-3 flex size-11 items-center justify-center rounded-2xl shadow-xs",
                  isLocalRuntime ? "border bg-background" : getToneClasses(customAgent?.avatarTone)
                )}
              >
                {isLocalRuntime ? (
                  <ProductBrandIcon hint={brandHint} className="size-5" />
                ) : (
                  <BotIcon aria-hidden="true" className="size-5" />
                )}
              </div>
              <h2 className="text-lg font-medium tracking-tight text-foreground">{displayName}</h2>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                {isLocalRuntime
                  ? `已直连本地 ${machine?.name ?? "主机"} 的 ${runtime?.displayName ?? "CLI"}${machine?.cwd ? `（工作目录：${machine.cwd}）` : ""}，可直接读写本地代码仓库或调用工作区工具。`
                  : customAgent?.role ||
                    "已就绪，直接发送消息即可开始一对一对话，支持上传附件与调用工作区工具。"}
              </p>
            </div>
          )}

          {messages.map((message, index) => {
            const prev = index > 0 ? messages[index - 1] : null;
            const next = index < messages.length - 1 ? messages[index + 1] : null;
            const currentDay = getDayKey(message.createdAt);
            const prevDay = prev ? getDayKey(prev.createdAt) : null;
            const showDatePill = currentDay !== prevDay;

            const isOutgoing = message.senderKind === "human";
            const groupedWithPrev =
              !showDatePill && prev !== null && prev.senderKind === message.senderKind;
            const isLastInGroup =
              next === null ||
              next.senderKind !== message.senderKind ||
              getDayKey(next.createdAt) !== currentDay;

            return (
              <Fragment key={message.id}>
                {showDatePill && (
                  <div className={cn("mb-4", index > 0 && "mt-5")}>
                    <ChatDatePill>{formatDatePillLabel(message.createdAt)}</ChatDatePill>
                  </div>
                )}

                <div className={cn(showDatePill ? "" : groupedWithPrev ? "pt-1" : "pt-3.5")}>
                  <ChatMessage
                    side={isOutgoing ? "outgoing" : "incoming"}
                    grouped={groupedWithPrev}
                    author={
                      !isOutgoing ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span>{displayName}</span>
                          {message.modelLabel && (
                            <span className="font-mono text-[10px] font-normal text-muted-foreground/75">
                              {message.modelLabel}
                            </span>
                          )}
                        </span>
                      ) : undefined
                    }
                    avatar={
                      !isOutgoing ? (
                        isLocalRuntime ? (
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-full border bg-background">
                            <ProductBrandIcon hint={brandHint} className="size-4" />
                          </span>
                        ) : (
                          <Avatar aria-hidden="true" className="size-7">
                            <AvatarFallback
                              className={cn(
                                "text-[11px] font-semibold",
                                getToneClasses(customAgent?.avatarTone)
                              )}
                            >
                              {avatarText.slice(0, 2)}
                            </AvatarFallback>
                          </Avatar>
                        )
                      ) : undefined
                    }
                    footer={
                      isLastInGroup ? (
                        <span className="text-[11px] text-muted-foreground">
                          {formatMessageTime(message.createdAt)}
                        </span>
                      ) : undefined
                    }
                  >
                    <div className="min-w-0 space-y-2">
                      {(message.thinking ||
                        (message.toolCalls && message.toolCalls.length > 0)) && (
                        <ChatExecutionTrace
                          thinking={message.thinking}
                          toolCalls={message.toolCalls}
                          hasAnswer={Boolean(message.content)}
                        />
                      )}
                      {message.content &&
                        (message.senderKind === "agent" ? (
                          <>
                            <MarkdownContent content={message.content} />
                            <ChatResponseActions content={message.content} />
                          </>
                        ) : (
                          <ChatMessageText text={message.content} />
                        ))}
                      {message.attachments && message.attachments.length > 0 && (
                        <MessageAttachments
                          attachments={message.attachments}
                          align={isOutgoing ? "end" : "start"}
                        />
                      )}
                    </div>
                  </ChatMessage>
                </div>
              </Fragment>
            );
          })}

          {streaming && (
            <div className="pt-3.5">
              {streaming.content || streaming.thinking || streaming.toolCalls.length > 0 ? (
                <ChatMessage
                  side="incoming"
                  author={
                    <span className="inline-flex items-center gap-1.5">
                      <span>{displayName}</span>
                      {streaming.modelLabel && (
                        <span className="font-mono text-[10px] font-normal text-muted-foreground/75">
                          {streaming.modelLabel}
                        </span>
                      )}
                    </span>
                  }
                  avatar={
                    isLocalRuntime ? (
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full border bg-background">
                        <ProductBrandIcon hint={brandHint} className="size-4" />
                      </span>
                    ) : (
                      <Avatar aria-hidden="true" className="size-7">
                        <AvatarFallback
                          className={cn(
                            "text-[11px] font-semibold",
                            getToneClasses(customAgent?.avatarTone)
                          )}
                        >
                          {avatarText.slice(0, 2)}
                        </AvatarFallback>
                      </Avatar>
                    )
                  }
                >
                  <div className="min-w-0 space-y-2">
                    <ChatExecutionTrace
                      thinking={streaming.thinking}
                      toolCalls={streaming.toolCalls}
                      isStreaming
                      hasAnswer={Boolean(streaming.content)}
                    />
                    {streaming.content ? (
                      <MarkdownContent content={streaming.content} isStreaming />
                    ) : null}
                  </div>
                </ChatMessage>
              ) : (
                <ChatTypingIndicator label={`${displayName} 正在思考…`} visible />
              )}
            </div>
          )}
        </div>
      </ChatConversation>

      <PromptStatusBanners
        commandNotice={commandNotice}
        onDismissNotice={onDismissNotice}
        errorBanner={errorBanner}
        errorActionLabel={!hasConfiguredProvider ? "去配置" : undefined}
        onErrorAction={!hasConfiguredProvider ? () => onOpenSettingsTab("providers") : undefined}
      />

      <div className="shrink-0 px-5 pt-1 pb-4">
        <div className="mx-auto w-full max-w-3xl">
          <AgentPromptBar
            surface="agent_chat"
            workspaceId={workspace.id}
            placeholder={
              isLocalRuntime
                ? `向本地 ${displayName} 下达指令，支持拖拽/粘贴文件…`
                : `给 ${displayName} 发消息，支持拖拽或粘贴截图与文档…`
            }
            draft={draft}
            onDraftChange={onDraftChange}
            onSend={(text, _value, attachments: MessageAttachment[]) => {
              scroll.scrollToLatest();
              return onSendMessage(
                text,
                attachments.length > 0 ? attachments.map((a) => a.fileId) : undefined
              );
            }}
            isBusy={isBusy}
            onAbort={onAbortStreaming}
            providers={providers}
            prefs={prefs}
            enabledWorkspaceConnectorIds={enabledWorkspaceConnectorIds}
            contextUsage={contextUsage}
            localRuntimeLabel={localLabel}
            localRuntimeBrandHint={brandHint}
            onSelectModelAndThinking={onSelectModelAndThinking}
            onToggleConnector={onToggleConnector}
            onRunPiCommand={onRunPiCommand}
            onResetSession={handleReset}
            onOpenSettings={(section) => onOpenSettingsTab(section)}
          />
        </div>
      </div>
    </section>
  );
}
