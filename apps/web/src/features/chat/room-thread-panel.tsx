"use client";

import {
  AlertCircleIcon,
  CheckCircle2Icon,
  Loader2Icon,
  SendIcon,
  Share2Icon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";
import { ChatConversation } from "@/components/chat/chat-conversation";
import { ChatMessage } from "@/components/chat/chat-message";
import { ChatMessageText } from "@/components/chat/chat-message-text";
import { ChatThinkingBlock } from "@/components/chat/chat-thinking-block";
import { ChatToolTraceList } from "@/components/chat/chat-tool-trace";
import { ChatTypingIndicator } from "@/components/chat/chat-typing-indicator";
import { useChatScroll } from "@/components/chat/hooks/use-chat-scroll";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ComposerValue } from "@/components/ui/composer";
import { Textarea } from "@/components/ui/textarea";
import { MessageAttachments } from "@/features/files/message-attachments";
import { AgentPromptBar } from "@/features/prompt-bar/agent-prompt-bar";
import { formatMessageTime } from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import type { StreamingDraftState } from "@/stores/workbench/types";
import type {
  ContextUsageSnapshot,
  MessageAttachment,
  ModelProviderItem,
  SessionExecutionPreferences,
  ThinkingLevel,
} from "@kova/protocol";
import type {
  Room,
  RoomThreadItem,
  RoomThreadMessageItem,
  SettingsSection,
} from "@/types/workbench";

interface RoomThreadPanelProps {
  room: Room;
  thread: RoomThreadItem;
  messages: RoomThreadMessageItem[];
  streaming: StreamingDraftState | null;
  errorBanner: string | null;
  currentUserId?: string;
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
  onSendMessage: (content: string, attachmentFileIds?: string[]) => Promise<void>;
  onAbortStreaming: () => void;
  onPreviewShare: () => Promise<{ ok: boolean; summary?: string; error?: string }>;
  onPublishShare: (content: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenSettingsTab: (section?: SettingsSection) => void;
  onJumpToTriggerMessage: (messageId: string) => void;
  onClose: () => void;
}

function getToneClass(tone?: string): string {
  switch (tone) {
    case "blue":
      return "bg-blue-600 text-white";
    case "emerald":
      return "bg-emerald-600 text-white";
    case "amber":
      return "bg-amber-600 text-white";
    case "violet":
      return "bg-violet-600 text-white";
    default:
      return "bg-foreground text-background";
  }
}

export function RoomThreadPanel({
  room,
  thread,
  messages,
  streaming,
  errorBanner,
  currentUserId,
  providers,
  prefs,
  enabledWorkspaceConnectorIds,
  contextUsage,
  draft,
  onDraftChange,
  onSelectModelAndThinking,
  onToggleConnector,
  onRunPiCommand,
  onSendMessage,
  onAbortStreaming,
  onPreviewShare,
  onPublishShare,
  onOpenSettingsTab,
  onJumpToTriggerMessage,
  onClose,
}: RoomThreadPanelProps): ReactElement {
  const [shareOpen, setShareOpen] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [shareDraft, setShareDraft] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [shareNotice, setShareNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(
    null
  );

  const isBusy = thread.status === "running" || Boolean(streaming);
  const isRuntimeAgent = thread.agentSource === "runtime";

  const layoutKey = `${thread.id}:${messages.length}:${streaming?.content.length ?? 0}:${streaming?.thinking?.length ?? 0}:${streaming?.toolCalls.length ?? 0}`;
  const scroll = useChatScroll({
    itemCount: messages.length + (streaming ? 1 : 0),
    layoutKey,
  });

  useEffect(() => {
    scroll.resetScroll(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.id]);

  const handleOpenShare = async (): Promise<void> => {
    setShareOpen(true);
    setShareNotice(null);
    setLoadingPreview(true);
    try {
      const res = await onPreviewShare();
      if (res.ok && typeof res.summary === "string") {
        setShareDraft(res.summary);
      } else {
        setShareNotice({ tone: "error", text: res.error ?? "生成总结失败，可直接手动填写" });
      }
    } finally {
      setLoadingPreview(false);
    }
  };

  const handlePublishShare = async (): Promise<void> => {
    if (!shareDraft.trim() || publishing) return;
    setPublishing(true);
    setShareNotice(null);
    try {
      const res = await onPublishShare(shareDraft.trim());
      if (res.ok) {
        setShareOpen(false);
        setShareNotice({ tone: "ok", text: "总结已分享到群聊" });
      } else {
        setShareNotice({ tone: "error", text: res.error ?? "分享失败" });
      }
    } finally {
      setPublishing(false);
    }
  };

  const handleSend = (text: string, _val: ComposerValue, attachments: MessageAttachment[]) => {
    scroll.scrollToLatest();
    return onSendMessage(
      text,
      attachments.length > 0 ? attachments.map((a) => a.fileId) : undefined
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          {isRuntimeAgent ? (
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border bg-background">
              <ProductBrandIcon hint={thread.brandHint} className="size-4" />
            </span>
          ) : (
            <span
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-lg text-[10.5px] font-semibold",
                getToneClass(thread.avatarTone)
              )}
            >
              {(thread.avatarText || thread.agentName).slice(0, 2)}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-xs font-semibold text-foreground">{thread.title}</h2>
              {isBusy ? (
                <Badge variant="info" size="sm" className="h-4 shrink-0 gap-1 px-1.5 text-[9.5px]">
                  <Loader2Icon aria-hidden="true" className="size-2.5 animate-spin" />
                  执行中
                </Badge>
              ) : thread.status === "failed" ? (
                <Badge variant="error" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
                  失败
                </Badge>
              ) : thread.sharedMessageId ? (
                <Badge variant="secondary" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
                  已分享
                </Badge>
              ) : (
                <Badge variant="success" size="sm" className="h-4 shrink-0 px-1.5 text-[9.5px]">
                  已完成
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
              <span className="truncate">{thread.agentName}</span>
              <span>·</span>
              <button
                type="button"
                onClick={() => onJumpToTriggerMessage(thread.triggerMessageId)}
                className="shrink-0 hover:text-foreground hover:underline"
              >
                定位原消息
              </button>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant={
              thread.status === "completed" && !thread.sharedMessageId ? "default" : "outline"
            }
            size="xs"
            disabled={isBusy || messages.length === 0}
            onClick={() => void handleOpenShare()}
            className="h-7 gap-1 px-2 text-[11px]"
          >
            <Share2Icon aria-hidden="true" className="size-3" />
            <span>{thread.sharedMessageId ? "再次分享" : "分享到群"}</span>
          </Button>
          <button
            type="button"
            aria-label="关闭二级会话"
            title="关闭二级会话"
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Share-to-Room Summary Preview Drawer */}
      {shareOpen && (
        <div className="shrink-0 space-y-2 border-b bg-muted/35 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
              <SparklesIcon aria-hidden="true" className="size-3.5 text-violet-500" />
              <span>总结并分享到「{room.name}」</span>
            </span>
            <button
              type="button"
              aria-label="取消分享"
              onClick={() => setShareOpen(false)}
              className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon aria-hidden="true" className="size-3" />
            </button>
          </div>

          {loadingPreview ? (
            <div className="flex h-24 items-center justify-center gap-2 rounded-xl border bg-background/80 text-xs text-muted-foreground">
              <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
              <span>正在提炼会话总结…</span>
            </div>
          ) : (
            <Textarea
              value={shareDraft}
              onChange={(e) => setShareDraft(e.target.value)}
              rows={4}
              placeholder="编辑要分享到群聊的结论摘要…"
              className="bg-background text-xs"
            />
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] text-muted-foreground">
              发送后将自动引用最初的触发消息
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={publishing}
                onClick={() => setShareOpen(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={loadingPreview || publishing || !shareDraft.trim()}
                onClick={() => void handlePublishShare()}
                className="gap-1"
              >
                <SendIcon aria-hidden="true" className="size-3" />
                {publishing ? "发送中..." : "发送到群"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {shareNotice && !shareOpen && (
        <div
          className={cn(
            "flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2 text-xs",
            shareNotice.tone === "ok"
              ? "bg-emerald-500/[0.08] text-emerald-700 dark:text-emerald-300"
              : "bg-destructive/10 text-destructive"
          )}
        >
          <span className="inline-flex items-center gap-1.5">
            {shareNotice.tone === "ok" ? (
              <CheckCircle2Icon aria-hidden="true" className="size-3.5" />
            ) : (
              <AlertCircleIcon aria-hidden="true" className="size-3.5" />
            )}
            <span>{shareNotice.text}</span>
          </span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setShareNotice(null)}
            className="rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <XIcon aria-hidden="true" className="size-3" />
          </button>
        </div>
      )}

      {/* Conversation Stream */}
      <ChatConversation
        scroll={scroll}
        label={`${thread.title} 二级会话`}
        jumpLabel="跳到最新"
        contentClassName="px-3.5 pb-4"
      >
        <div className="flex flex-col pt-3">
          {messages.map((msg, idx) => {
            const isOutgoing = currentUserId
              ? msg.senderKind === "human" && msg.senderId === currentUserId
              : msg.senderKind === "human";
            const prev = idx > 0 ? messages[idx - 1] : null;
            const grouped = prev !== null && prev.senderId === msg.senderId;

            return (
              <div key={msg.id} className={grouped ? "pt-1" : "pt-3"}>
                <ChatMessage
                  side={isOutgoing ? "outgoing" : "incoming"}
                  grouped={grouped}
                  author={
                    !isOutgoing ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span>{msg.senderName}</span>
                        {msg.modelLabel && (
                          <span className="font-mono text-[10px] font-normal text-muted-foreground/75">
                            {msg.modelLabel}
                          </span>
                        )}
                      </span>
                    ) : undefined
                  }
                  avatar={
                    !isOutgoing ? (
                      isRuntimeAgent ? (
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full border bg-background">
                          <ProductBrandIcon hint={thread.brandHint} className="size-3.5" />
                        </span>
                      ) : (
                        <Avatar aria-hidden="true" className="size-6">
                          <AvatarFallback className="bg-violet-500/15 text-[10px] font-semibold text-violet-700 dark:text-violet-200">
                            {(thread.avatarText || msg.senderName).slice(0, 2)}
                          </AvatarFallback>
                        </Avatar>
                      )
                    ) : undefined
                  }
                  footer={
                    <span className="text-[10.5px] text-muted-foreground">
                      {formatMessageTime(msg.createdAt)}
                    </span>
                  }
                >
                  <div className="space-y-2">
                    {msg.thinking && <ChatThinkingBlock thinking={msg.thinking} />}
                    {msg.toolCalls && msg.toolCalls.length > 0 && (
                      <ChatToolTraceList toolCalls={msg.toolCalls} />
                    )}
                    {msg.content && <ChatMessageText text={msg.content} />}
                    {msg.attachments && msg.attachments.length > 0 && (
                      <MessageAttachments
                        attachments={msg.attachments}
                        align={isOutgoing ? "end" : "start"}
                      />
                    )}
                  </div>
                </ChatMessage>
              </div>
            );
          })}

          {streaming && (
            <div className="pt-3">
              {streaming.content || streaming.thinking || streaming.toolCalls.length > 0 ? (
                <ChatMessage
                  side="incoming"
                  author={
                    <span className="inline-flex items-center gap-1.5">
                      <span>{streaming.agentName}</span>
                      {streaming.modelLabel && (
                        <span className="font-mono text-[10px] font-normal text-muted-foreground/75">
                          {streaming.modelLabel}
                        </span>
                      )}
                    </span>
                  }
                  avatar={
                    isRuntimeAgent ? (
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full border bg-background">
                        <ProductBrandIcon hint={thread.brandHint} className="size-3.5" />
                      </span>
                    ) : (
                      <Avatar aria-hidden="true" className="size-6">
                        <AvatarFallback className="bg-violet-500/15 text-[10px] font-semibold text-violet-700 dark:text-violet-200">
                          {(thread.avatarText || streaming.agentName).slice(0, 2)}
                        </AvatarFallback>
                      </Avatar>
                    )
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
                      <p className="m-0 text-xs text-muted-foreground">正在执行工具并整理回复…</p>
                    ) : null}
                  </div>
                </ChatMessage>
              ) : (
                <ChatTypingIndicator label={`${streaming.agentName} 正在思考…`} visible />
              )}
            </div>
          )}

          {!streaming && thread.status === "running" && (
            <div className="pt-3">
              <ChatTypingIndicator label={`${thread.agentName} 正在处理中…`} visible />
            </div>
          )}
        </div>
      </ChatConversation>

      {errorBanner && (
        <div className="mx-3.5 mb-2 flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
          <AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{errorBanner}</span>
        </div>
      )}

      {/* Thread Follow-up Composer */}
      <div className="shrink-0 border-t px-3 py-2.5">
        <AgentPromptBar
          surface="room_thread"
          workspaceId={room.workspaceId}
          uploadContext={{ roomId: room.id }}
          placeholder={`继续和 ${thread.agentName} 深入交流…`}
          draft={draft}
          onDraftChange={onDraftChange}
          onSend={handleSend}
          isBusy={isBusy}
          onAbort={onAbortStreaming}
          providers={providers}
          prefs={prefs}
          enabledWorkspaceConnectorIds={enabledWorkspaceConnectorIds}
          contextUsage={contextUsage}
          localRuntimeLabel={isRuntimeAgent ? thread.agentName : null}
          localRuntimeBrandHint={isRuntimeAgent ? thread.brandHint : null}
          onSelectModelAndThinking={onSelectModelAndThinking}
          onToggleConnector={onToggleConnector}
          onRunPiCommand={onRunPiCommand}
          onOpenSettings={onOpenSettingsTab}
        />
      </div>
    </div>
  );
}
