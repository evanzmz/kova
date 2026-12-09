"use client";

import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderOpenIcon,
  HistoryIcon,
  Loader2Icon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactElement, useState } from "react";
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
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { RadioGroupPrimitive, RadioPrimitive } from "@/components/ui/radio-group";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Separator } from "@/components/ui/separator";
import { formatRelativeUpdate } from "@/lib/time-utils";
import { cn } from "@/lib/utils";
import type { StreamingDraftState } from "@/stores/workbench-store";
import type { PiRuntimeInfo, TaskAsset, TaskItem, TaskSession } from "@/types/workbench";
import { ASSET_KIND_LABEL, AssetKindIcon } from "./task-asset-dialogs";

type SidecarFilter = "all" | "sessions" | "assets";

interface TaskSidecarPanelProps {
  task: TaskItem;
  taskSessions: TaskSession[];
  assets: TaskAsset[];
  sessionTitleById: Record<string, string>;
  streamingByTaskSession: Record<string, StreamingDraftState>;
  piInfo: PiRuntimeInfo | null;
  onOpenSession: (sessionId: string) => void;
  onCreateSession?: () => void;
  onDeleteSession?: (sessionId: string) => Promise<boolean>;
  creatingSession?: boolean;
  onOpenAddAsset: () => void;
  onPreviewAsset: (asset: TaskAsset) => void;
  canDeleteAsset?: (asset: TaskAsset) => boolean;
  onDeleteAsset: (assetId: string) => void;
}

export function TaskSidecarPanel({
  task,
  taskSessions,
  assets,
  sessionTitleById,
  streamingByTaskSession,
  piInfo,
  onOpenSession,
  onCreateSession,
  onDeleteSession,
  creatingSession = false,
  onOpenAddAsset,
  onPreviewAsset,
  canDeleteAsset,
  onDeleteAsset,
}: TaskSidecarPanelProps): ReactElement {
  const [sidecarFilter, setSidecarFilter] = useState<SidecarFilter>("all");
  const [sessionsOpen, setSessionsOpen] = useState(true);
  const [assetsOpen, setAssetsOpen] = useState(true);
  const [pendingDeleteSession, setPendingDeleteSession] = useState<TaskSession | null>(null);
  const [deletingSession, setDeletingSession] = useState(false);

  const showSessions = sidecarFilter === "all" || sidecarFilter === "sessions";
  const showAssets = sidecarFilter === "all" || sidecarFilter === "assets";

  return (
    <aside
      aria-label="任务历史会话与产出资产"
      className="flex w-[320px] shrink-0 flex-col border-l bg-muted/20 lg:w-[356px]"
    >
      <div className="shrink-0 border-b px-3.5 py-2.5">
        <SegmentedControl
          aria-label="右侧面板筛选"
          size="sm"
          className="w-full"
          render={
            <RadioGroupPrimitive
              value={sidecarFilter}
              onValueChange={(value) => {
                if (value === "all" || value === "sessions" || value === "assets") {
                  setSidecarFilter(value);
                }
              }}
            />
          }
        >
          <SegmentedControlItem
            render={<RadioPrimitive.Root value="all" />}
            className="flex-1 justify-center"
          >
            全部
          </SegmentedControlItem>
          <SegmentedControlItem
            render={<RadioPrimitive.Root value="sessions" />}
            className="flex-1 justify-center"
          >
            会话 ({taskSessions.length})
          </SegmentedControlItem>
          <SegmentedControlItem
            render={<RadioPrimitive.Root value="assets" />}
            className="flex-1 justify-center"
          >
            资产 ({assets.length})
          </SegmentedControlItem>
        </SegmentedControl>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5">
        {showSessions && (
          <Collapsible open={sessionsOpen} onOpenChange={setSessionsOpen}>
            <div className="flex items-center justify-between gap-2">
              <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-0.5 text-left text-xs font-semibold text-foreground transition-colors hover:text-foreground/80">
                {sessionsOpen ? (
                  <ChevronDownIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                ) : (
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                )}
                <HistoryIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span>我的会话</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground tabular-nums">
                  {taskSessions.length}
                </span>
              </CollapsibleTrigger>
              {task.status === "in_progress" && onCreateSession && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={creatingSession}
                  onClick={onCreateSession}
                  className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <PlusIcon aria-hidden="true" className="size-3" />
                  新建会话
                </Button>
              )}
            </div>

            <CollapsiblePanel>
              <div className="pt-2.5">
                {taskSessions.length === 0 ? (
                  <div className="rounded-xl border border-dashed bg-background/70 px-3.5 py-5 text-center">
                    <p className="text-xs font-medium text-foreground">暂无执行会话</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      {task.status === "in_progress"
                        ? "点击「新建会话」即可开启与 AI 的专属私聊执行会话。"
                        : task.status === "todo"
                          ? "点击顶部「执行」即可开启专属执行会话。"
                          : "将任务状态切换为「待办」或「进行中」后，可开启专属执行会话。"}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {taskSessions.map((session) => {
                      const lastMsg = session.messages[session.messages.length - 1];
                      const isStreaming = Boolean(streamingByTaskSession[session.id]);
                      const shortModel = session.modelLabel?.split("/").pop();

                      return (
                        <div
                          key={session.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => onOpenSession(session.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onOpenSession(session.id);
                            }
                          }}
                          className="group cursor-pointer rounded-xl border border-border/80 bg-card p-3 text-left shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-all hover:border-foreground/25 hover:shadow-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <ProductBrandIcon
                                hint={session.modelLabel ?? piInfo?.provider ?? piInfo?.model}
                                className="size-3.5"
                              />
                              <span className="truncate text-xs font-semibold text-foreground">
                                {session.title}
                              </span>
                              {isStreaming && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                                  <Loader2Icon
                                    aria-hidden="true"
                                    className="size-2.5 animate-spin"
                                  />
                                  运行中
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5">
                              {onDeleteSession && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={`删除会话 ${session.title}`}
                                  title="删除会话"
                                  className="size-5 text-muted-foreground opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:text-destructive"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPendingDeleteSession(session);
                                  }}
                                >
                                  <Trash2Icon aria-hidden="true" className="size-3" />
                                </Button>
                              )}
                              <ArrowUpRightIcon
                                aria-hidden="true"
                                className="size-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                              />
                            </div>
                          </div>

                          <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                            {lastMsg
                              ? `${lastMsg.senderKind === "human" ? "我" : lastMsg.senderName}: ${lastMsg.content}`
                              : "尚未发送消息，点击继续执行"}
                          </p>

                          <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {session.agentName && (
                                <span className="shrink-0 rounded bg-muted px-1.5 py-px text-[10px] font-medium text-foreground/80">
                                  {session.agentName}
                                </span>
                              )}
                              <span>{session.messages.length} 条消息</span>
                              {shortModel && (
                                <>
                                  <span className="text-border">·</span>
                                  <span className="truncate font-mono">{shortModel}</span>
                                </>
                              )}
                            </div>
                            <span className="shrink-0">
                              {formatRelativeUpdate(session.updatedAt).replace(/^更新于\s*/, "")}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </CollapsiblePanel>
          </Collapsible>
        )}

        {showSessions && showAssets && <Separator />}

        {showAssets && (
          <Collapsible open={assetsOpen} onOpenChange={setAssetsOpen}>
            <div className="flex items-center justify-between gap-2">
              <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-0.5 text-left text-xs font-semibold text-foreground transition-colors hover:text-foreground/80">
                {assetsOpen ? (
                  <ChevronDownIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                ) : (
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                )}
                <FolderOpenIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span>产出资产</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground tabular-nums">
                  {assets.length}
                </span>
              </CollapsibleTrigger>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-6 shrink-0 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                onClick={onOpenAddAsset}
              >
                <PlusIcon aria-hidden="true" className="size-3" />
                添加
              </Button>
            </div>

            <CollapsiblePanel>
              <div className="pt-2.5">
                {assets.length === 0 ? (
                  <div className="rounded-xl border border-dashed bg-background/70 px-3.5 py-5 text-center">
                    <p className="text-xs font-medium text-foreground">暂无任务资产</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      AI
                      在会话中写入/修改的文件、一键保存的回复片段，或手动沉淀的笔记与链接会自动汇总在这里。
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {assets.map((asset) => {
                      const sourceSessionName = asset.sessionId
                        ? sessionTitleById[asset.sessionId]
                        : undefined;
                      const subtitle = asset.pathOrUrl || asset.content;

                      return (
                        <div
                          key={asset.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => onPreviewAsset(asset)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onPreviewAsset(asset);
                            }
                          }}
                          className="group relative cursor-pointer rounded-xl border border-border/80 bg-card p-2.5 text-left shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-all hover:border-foreground/25 hover:shadow-xs"
                        >
                          <div className="flex items-start gap-2.5">
                            <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted/65">
                              <AssetKindIcon kind={asset.kind} className="size-3.5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="truncate text-xs font-medium text-foreground">
                                  {asset.title}
                                </span>
                                {(canDeleteAsset ? canDeleteAsset(asset) : true) && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`删除资产 ${asset.title}`}
                                    className="size-5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteAsset(asset.id);
                                    }}
                                  >
                                    <Trash2Icon aria-hidden="true" className="size-3" />
                                  </Button>
                                )}
                              </div>

                              {subtitle && (
                                <p
                                  className={cn(
                                    "mt-0.5 truncate text-[11px] text-muted-foreground",
                                    (asset.kind === "file" || asset.kind === "link") && "font-mono"
                                  )}
                                >
                                  {subtitle}
                                </p>
                              )}

                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                                <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground/80">
                                  {ASSET_KIND_LABEL[asset.kind]}
                                </span>
                                {asset.sourceTool && (
                                  <span className="rounded bg-muted/70 px-1.5 py-0.5 font-mono">
                                    {asset.sourceTool}
                                  </span>
                                )}
                                {sourceSessionName && (
                                  <span className="truncate">{sourceSessionName}</span>
                                )}
                                <span className="ms-auto">
                                  {formatRelativeUpdate(asset.createdAt).replace(/^更新于\s*/, "")}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </div>

      <AlertDialog
        open={Boolean(pendingDeleteSession)}
        onOpenChange={(open) => {
          if (!open && !deletingSession) setPendingDeleteSession(null);
        }}
      >
        <AlertDialogPopup>
          {pendingDeleteSession && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>确认删除「{pendingDeleteSession.title}」</AlertDialogTitle>
                <AlertDialogDescription>
                  删除后将从当前任务详情与左侧「最近会话」中移除，该会话沉淀到任务的「产出资产」仍会保留；记录采用软删除。
                  {streamingByTaskSession[pendingDeleteSession.id]
                    ? " 当前会话正在运行中，删除将同时中止这次生成。"
                    : ""}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose
                  render={<Button type="button" variant="ghost" disabled={deletingSession} />}
                >
                  取消
                </AlertDialogClose>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={deletingSession}
                  onClick={async () => {
                    if (!pendingDeleteSession || !onDeleteSession || deletingSession) return;
                    setDeletingSession(true);
                    try {
                      await onDeleteSession(pendingDeleteSession.id);
                      setPendingDeleteSession(null);
                    } finally {
                      setDeletingSession(false);
                    }
                  }}
                >
                  {deletingSession ? "删除中..." : "确认删除"}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogPopup>
      </AlertDialog>
    </aside>
  );
}
