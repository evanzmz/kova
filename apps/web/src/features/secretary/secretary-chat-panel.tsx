"use client";

import { AlertCircleIcon, RotateCcwIcon, SettingsIcon, SparklesIcon } from "lucide-react";
import { Fragment, type ReactElement, useEffect, useState } from "react";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { ChatDatePill } from "@/components/chat/chat-date-pill";
import { ChatMessage } from "@/components/chat/chat-message";
import { ChatMessageText } from "@/components/chat/chat-message-text";
import { ChatThinkingBlock } from "@/components/chat/chat-thinking-block";
import { ChatToolTraceList } from "@/components/chat/chat-tool-trace";
import { ChatTypingIndicator } from "@/components/chat/chat-typing-indicator";
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { ComposerValue } from "@/components/ui/composer";
import { formatDatePillLabel, formatMessageTime, getDayKey } from "@/lib/time-utils";
import { MessageAttachments } from "@/features/files/message-attachments";
import { AgentPromptBar } from "@/features/prompt-bar/agent-prompt-bar";
import { PromptStatusBanners } from "@/features/prompt-bar/prompt-status-banners";
import { cn } from "@/lib/utils";
import type {
  ContextUsageSnapshot,
  MessageAttachment,
  ModelProviderItem,
  SessionExecutionPreferences,
  ThinkingLevel,
} from "@kova/protocol";
import type { SecretaryMessageItem } from "@/types/workbench";
import type { StreamingDraftState } from "@/stores/workbench-store";
import type { SettingsSection, Workspace } from "@/types/workbench";

interface SecretaryChatPanelProps {
  workspace: Workspace;
  messages: SecretaryMessageItem[];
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
  onOpenSettingsTab: (section?: SettingsSection) => void;
}

const QUICK_PROMPTS = [
  {
    title: "总览群聊与看板进度",
    description: "汇总结论近期群聊讨论重点，并列出待推进的任务事项",
    prompt: "帮我总览当前工作区群聊的近期讨论动态与看板任务进展，指出重点或阻塞事项。",
  },
  {
    title: "拆解并创建待办任务",
    description: "把想法或需求自动拆解为结构化任务并写入看板",
    prompt: "帮我先看下当前任务清单，再一起梳理需要新建或调整的任务。",
  },
  {
    title: "推进状态与拉起执行",
    description: "更新任务状态、添加进展评论，或一键创建任务执行会话",
    prompt: "检查当前待办和进行中的任务，告诉我哪些可以直接拉起会话推进。",
  },
  {
    title: "检查运行时与工作区文件",
    description: "查询本机/云端节点在线状态，或读写当前工作区与个人隔离文件",
    prompt: "帮我查看当前工作区在线的运行时节点与工作区文件列表，并简述目前环境状态。",
  },
] as const;

export function SecretaryChatPanel({
  workspace,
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
  onOpenSettingsTab,
}: SecretaryChatPanelProps): ReactElement {
  const [resetting, setResetting] = useState(false);

  const hasConfiguredProvider = providers.some((p) => p.enabled && p.models.length > 0);
  const isBusy = Boolean(streaming);

  const layoutKey = `${workspace.id}:${messages.length}:${streaming?.content.length ?? 0}:${streaming?.thinking?.length ?? 0}:${streaming?.toolCalls.length ?? 0}`;
  const scroll = useChatScroll({
    itemCount: messages.length + (streaming ? 1 : 0),
    layoutKey,
  });

  useEffect(() => {
    scroll.resetScroll(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.id]);

  const handleQuickPrompt = (prompt: string): void => {
    if (isBusy || !hasConfiguredProvider) return;
    scroll.scrollToLatest();
    onDraftChange([]);
    void onSendMessage(prompt);
  };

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
      aria-label="kova 对话"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Minimal Header */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 px-5">
        <div className="flex min-w-0 items-center gap-2">
          <SparklesIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <h1 className="truncate text-sm font-medium text-foreground">kova</h1>
        </div>

        <div className="flex shrink-0 items-center gap-1">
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
        </div>
      </header>

      {/* Main Centered Conversation Feed */}
      <ChatConversation
        scroll={scroll}
        label="kova 对话记录"
        jumpLabel="跳到最新消息"
        contentClassName="px-5 pb-6"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col pt-4">
          {/* Unconfigured Provider Callout */}
          {!hasConfiguredProvider && (
            <div className="my-8 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-5">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <AlertCircleIcon aria-hidden="true" className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold text-foreground">尚未配置模型服务商</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    请先在设置页添加并启用至少一个模型服务商（支持
                    DeepSeek、OpenAI、Anthropic、Gemini 或自定义兼容接口），即可开始与 kova 对话。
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

          {/* Minimal Empty-State Capabilities Hints (hidden automatically once chatting starts) */}
          {messages.length === 0 && !streaming && hasConfiguredProvider && (
            <div className="flex flex-col items-center py-14 text-center">
              <div className="mb-3 flex size-10 items-center justify-center rounded-2xl bg-foreground text-background shadow-xs">
                <SparklesIcon aria-hidden="true" className="size-4" />
              </div>
              <h2 className="text-lg font-medium tracking-tight text-foreground">kova</h2>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                我可以帮你查看群聊进展、管理看板任务、调度执行，或直接协助读写代码。
              </p>

              <div className="mt-6 grid w-full max-w-2xl grid-cols-1 gap-2 text-left sm:grid-cols-2">
                {QUICK_PROMPTS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => handleQuickPrompt(item.prompt)}
                    className="rounded-xl border border-border/75 bg-card/50 px-3.5 py-2.5 transition-colors hover:border-foreground/20 hover:bg-accent/45"
                  >
                    <div className="text-xs font-medium text-foreground">{item.title}</div>
                    <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                      {item.description}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Persistent Message Thread */}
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
                          <span>kova</span>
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
                        <Avatar aria-hidden="true" className="size-7">
                          <AvatarFallback className="bg-foreground text-[11px] font-semibold text-background">
                            m
                          </AvatarFallback>
                        </Avatar>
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
                    <div className="space-y-2">
                      {message.thinking && <ChatThinkingBlock thinking={message.thinking} />}
                      {message.toolCalls && message.toolCalls.length > 0 && (
                        <ChatToolTraceList toolCalls={message.toolCalls} />
                      )}
                      {message.content && <ChatMessageText text={message.content} />}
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

          {/* Live Streaming Assistant Reply */}
          {streaming && (
            <div className="pt-3.5">
              {streaming.content || streaming.thinking || streaming.toolCalls.length > 0 ? (
                <ChatMessage
                  side="incoming"
                  author={
                    <span className="inline-flex items-center gap-1.5">
                      <span>kova</span>
                      {streaming.modelLabel && (
                        <span className="font-mono text-[10px] font-normal text-muted-foreground/75">
                          {streaming.modelLabel}
                        </span>
                      )}
                    </span>
                  }
                  avatar={
                    <Avatar aria-hidden="true" className="size-7">
                      <AvatarFallback className="bg-foreground text-[11px] font-semibold text-background">
                        m
                      </AvatarFallback>
                    </Avatar>
                  }
                >
                  <div className="space-y-2">
                    <ChatThinkingBlock
                      thinking={streaming.thinking}
                      isStreaming
                      hasAnswer={Boolean(streaming.content)}
                    />
                    <ChatToolTraceList toolCalls={streaming.toolCalls} />
                    {streaming.content ? (
                      <ChatMessageText text={streaming.content} />
                    ) : streaming.toolCalls.length > 0 ? (
                      <p className="m-0 text-sm text-muted-foreground">正在处理中…</p>
                    ) : null}
                  </div>
                </ChatMessage>
              ) : (
                <ChatTypingIndicator label="kova 正在思考…" visible />
              )}
            </div>
          )}
        </div>
      </ChatConversation>

      {/* Command Notice / Error Banner */}
      <PromptStatusBanners
        commandNotice={commandNotice}
        onDismissNotice={onDismissNotice}
        errorBanner={errorBanner}
        errorActionLabel={!hasConfiguredProvider ? "去配置" : undefined}
        onErrorAction={!hasConfiguredProvider ? () => onOpenSettingsTab("providers") : undefined}
      />

      {/* Unified Minimal Prompt Bar */}
      <div className="shrink-0 px-5 pt-1 pb-4">
        <div className="mx-auto w-full max-w-3xl">
          <AgentPromptBar
            surface="secretary"
            workspaceId={workspace.id}
            placeholder="问点什么，支持拖拽或粘贴截图与文档…"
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
