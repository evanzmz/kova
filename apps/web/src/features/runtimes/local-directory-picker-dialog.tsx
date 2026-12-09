"use client";

import {
  AlertCircleIcon,
  ArrowUpIcon,
  CheckIcon,
  FolderGit2Icon,
  FolderIcon,
  FolderPlusIcon,
  GitBranchIcon,
  HomeIcon,
  LaptopIcon,
  Loader2Icon,
  LockIcon,
  SparklesIcon,
  TerminalIcon,
} from "lucide-react";
import { type FormEvent, type ReactElement, useEffect, useMemo, useState } from "react";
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import type { DaemonDirectoryBrowseResponse } from "@kova/protocol";
import type { RuntimeMachineItem } from "@/types/workbench";

export interface LocalDirectoryPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  machines: RuntimeMachineItem[];
  preferredMachineId?: string;
  currentPath?: string | null;
  defaultHintPath: string;
  isLockedSwitch?: boolean;
  onConfirm: (workingDirectory: string | null) => Promise<{ ok?: boolean; error?: string } | void>;
}

async function fetchMachineDirectories(
  machineId: string,
  targetPath?: string
): Promise<DaemonDirectoryBrowseResponse & { error?: string }> {
  const qs = targetPath?.trim() ? `?path=${encodeURIComponent(targetPath.trim())}` : "";
  const res = await fetch(
    `/api/runtimes/machines/${encodeURIComponent(machineId)}/directories${qs}`
  );
  const data = (await res.json().catch(() => ({}))) as DaemonDirectoryBrowseResponse & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error ?? `读取本地目录失败 (${res.status})`);
  }
  return data;
}

export function LocalDirectoryPickerDialog({
  open,
  onOpenChange,
  title = "选择本地工作目录",
  description = "选择希望本地 Agent 读写执行的代码仓库或项目目录，也可恢复由 Kova 自动划分的隔离目录。",
  machines,
  preferredMachineId,
  currentPath,
  defaultHintPath,
  isLockedSwitch = false,
  onConfirm,
}: LocalDirectoryPickerDialogProps): ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open ? (
          <LocalDirectoryPickerBody
            key={`${preferredMachineId ?? ""}:${currentPath ?? ""}`}
            machines={machines}
            preferredMachineId={preferredMachineId}
            currentPath={currentPath}
            defaultHintPath={defaultHintPath}
            isLockedSwitch={isLockedSwitch}
            onClose={() => onOpenChange(false)}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function LocalDirectoryPickerBody({
  machines,
  preferredMachineId,
  currentPath,
  defaultHintPath,
  isLockedSwitch,
  onClose,
  onConfirm,
}: {
  machines: RuntimeMachineItem[];
  preferredMachineId?: string;
  currentPath?: string | null;
  defaultHintPath: string;
  isLockedSwitch: boolean;
  onClose: () => void;
  onConfirm: (workingDirectory: string | null) => Promise<{ ok?: boolean; error?: string } | void>;
}): ReactElement {
  const localMachines = useMemo(() => machines.filter((m) => m.kind === "local"), [machines]);
  const onlineMachines = useMemo(
    () => localMachines.filter((m) => m.status === "online"),
    [localMachines]
  );

  const initialMachine =
    localMachines.find((m) => m.id === preferredMachineId) ?? onlineMachines[0] ?? localMachines[0];
  const isManagedCurrent = Boolean(currentPath?.trim().startsWith("~/.kova/workspaces/"));
  const initialCustomPath =
    currentPath && !isManagedCurrent ? currentPath : (initialMachine?.cwd ?? "");

  const [selectedMachineId, setSelectedMachineId] = useState<string>(initialMachine?.id ?? "");
  const [pathInput, setPathInput] = useState<string>(initialCustomPath);
  const [browseData, setBrowseData] = useState<DaemonDirectoryBrowseResponse | null>(null);
  const [browsing, setBrowsing] = useState<boolean>(
    Boolean(initialMachine && initialMachine.status === "online")
  );
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const activeMachine = useMemo(
    () =>
      localMachines.find((m) => m.id === selectedMachineId) ??
      localMachines.find((m) => m.id === preferredMachineId) ??
      onlineMachines[0] ??
      localMachines[0],
    [localMachines, onlineMachines, preferredMachineId, selectedMachineId]
  );

  const loadDirectory = async (machineId: string, targetPath?: string): Promise<void> => {
    setBrowsing(true);
    setBrowseError(null);
    try {
      const data = await fetchMachineDirectories(machineId, targetPath);
      setBrowseData(data);
      if (data.error) {
        setBrowseError(data.error);
      } else if (data.currentPath) {
        setPathInput(data.currentPath);
      }
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : "请求本地目录失败");
    } finally {
      setBrowsing(false);
    }
  };

  useEffect(() => {
    if (!initialMachine || initialMachine.status !== "online") return;
    let cancelled = false;
    const initialTarget = currentPath && !isManagedCurrent ? currentPath : undefined;
    void fetchMachineDirectories(initialMachine.id, initialTarget)
      .then((data) => {
        if (cancelled) return;
        setBrowseData(data);
        if (data.error) {
          setBrowseError(data.error);
        } else if (data.currentPath) {
          setPathInput(data.currentPath);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setBrowseError(err instanceof Error ? err.message : "请求本地目录失败");
      })
      .finally(() => {
        if (!cancelled) {
          setBrowsing(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // Initial mount fetch for opened picker body
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConfirmPath = async (nextDir: string | null): Promise<void> => {
    if (saving) return;
    setSaving(true);
    setSubmitError(null);
    try {
      const res = await onConfirm(nextDir);
      if (res && res.ok === false) {
        setSubmitError(res.error ?? "更新工作目录失败");
        return;
      }
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "更新工作目录失败");
    } finally {
      setSaving(false);
    }
  };

  const handleNavigateSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!activeMachine || activeMachine.status !== "online" || !pathInput.trim()) return;
    void loadDirectory(activeMachine.id, pathInput.trim());
  };

  const handleCreateFolder = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const base = browseData?.currentPath || pathInput.trim();
    const folder = newFolderName.trim();
    if (!activeMachine || !base || !folder) return;
    setBrowsing(true);
    setBrowseError(null);
    try {
      const res = await fetch(
        `/api/runtimes/machines/${encodeURIComponent(activeMachine.id)}/directories`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "mkdir", path: base, folderName: folder }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as DaemonDirectoryBrowseResponse & {
        error?: string;
      };
      if (!res.ok) {
        setBrowseError(data.error ?? `创建文件夹失败 (${res.status})`);
        return;
      }
      setBrowseData(data);
      if (data.error) {
        setBrowseError(data.error);
      } else {
        setPathInput(data.currentPath);
        setNewFolderOpen(false);
        setNewFolderName("");
      }
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : "创建文件夹失败");
    } finally {
      setBrowsing(false);
    }
  };

  return (
    <>
      <DialogPanel className="space-y-3.5">
        {isLockedSwitch && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            <LockIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span>
              当前会话已开始并锁定目录；选择新目录后将自动为您新建一个空白会话，避免切换仓库污染上下文。
            </span>
          </div>
        )}

        {/* Default Managed Directory Option */}
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-muted/25 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <SparklesIcon aria-hidden="true" className="size-3.5 text-violet-500" />
              <span>默认自动隔离目录</span>
              {(!currentPath || isManagedCurrent) && (
                <Badge variant="outline" className="h-4 px-1.5 text-[10px] font-normal">
                  当前生效
                </Badge>
              )}
            </div>
            <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
              {defaultHintPath}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={saving}
            onClick={() => void handleConfirmPath(null)}
            className="shrink-0"
          >
            使用默认目录
          </Button>
        </div>

        {/* Local Host Switcher */}
        {localMachines.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">浏览节点：</span>
            {localMachines.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setSelectedMachineId(m.id);
                  setBrowseData(null);
                  setBrowseError(null);
                  if (m.status === "online") {
                    void loadDirectory(m.id);
                  }
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-colors",
                  activeMachine?.id === m.id
                    ? "border-foreground/40 bg-accent font-medium text-foreground"
                    : "border-border text-muted-foreground hover:bg-accent/50"
                )}
              >
                <LaptopIcon aria-hidden="true" className="size-3" />
                <span>{m.name}</span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    m.status === "online" ? "bg-emerald-500" : "bg-muted-foreground/45"
                  )}
                />
              </button>
            ))}
          </div>
        )}

        {/* Path Bar */}
        <form onSubmit={handleNavigateSubmit} className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Input
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="输入本地文件夹绝对路径，如 /Users/name/Projects/app"
              className="font-mono text-xs"
            />
            {activeMachine?.status === "online" && (
              <>
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  disabled={browsing || !pathInput.trim()}
                  className="shrink-0"
                >
                  {browsing ? (
                    <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                  ) : (
                    "浏览"
                  )}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  title="在当前目录新建子文件夹"
                  onClick={() => setNewFolderOpen((v) => !v)}
                  className="shrink-0"
                >
                  <FolderPlusIcon aria-hidden="true" className="size-3.5" />
                </Button>
              </>
            )}
          </div>
        </form>

        {newFolderOpen && activeMachine?.status === "online" && (
          <form
            onSubmit={(e) => void handleCreateFolder(e)}
            className="flex items-center gap-1.5 rounded-lg border bg-muted/20 p-2"
          >
            <Input
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="输入新文件夹名称"
              className="h-7 text-xs"
              autoFocus
            />
            <Button
              type="submit"
              size="xs"
              disabled={browsing || !newFolderName.trim()}
              className="shrink-0"
            >
              新建并进入
            </Button>
          </form>
        )}

        {/* Quick Jump Roots */}
        {((browseData?.roots && browseData.roots.length > 0) || activeMachine?.cwd) && (
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-muted-foreground">常用目录与代码库</div>
            <div className="flex flex-wrap gap-1.5">
              {browseData?.roots
                ? browseData.roots.map((root) => (
                    <button
                      key={root.path}
                      type="button"
                      onClick={() => {
                        setPathInput(root.path);
                        if (activeMachine?.status === "online") {
                          void loadDirectory(activeMachine.id, root.path);
                        }
                      }}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors",
                        pathInput === root.path
                          ? "border-foreground/40 bg-accent font-medium text-foreground"
                          : "border-border/80 bg-background text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                      )}
                      title={root.path}
                    >
                      {root.isGitRepo ? (
                        <GitBranchIcon aria-hidden="true" className="size-3 text-emerald-600" />
                      ) : root.kind === "home" ? (
                        <HomeIcon aria-hidden="true" className="size-3" />
                      ) : root.kind === "startup" ? (
                        <TerminalIcon aria-hidden="true" className="size-3" />
                      ) : (
                        <FolderIcon aria-hidden="true" className="size-3" />
                      )}
                      <span className="max-w-[140px] truncate">{root.label}</span>
                    </button>
                  ))
                : activeMachine?.cwd && (
                    <button
                      type="button"
                      onClick={() => {
                        setPathInput(activeMachine.cwd!);
                        if (activeMachine.status === "online") {
                          void loadDirectory(activeMachine.id, activeMachine.cwd);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-background px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                    >
                      <TerminalIcon aria-hidden="true" className="size-3" />
                      <span>终端启动目录 ({activeMachine.cwd})</span>
                    </button>
                  )}
            </div>
          </div>
        )}

        {/* Directory Browser List */}
        {browseError && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-300">
            <AlertCircleIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span>{browseError}</span>
          </div>
        )}

        {activeMachine?.status === "online" && browseData && (
          <div className="overflow-hidden rounded-xl border bg-background">
            <div className="flex items-center justify-between gap-2 border-b bg-muted/20 px-3 py-1.5 text-[11px]">
              <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                {browseData.currentPath}
              </span>
              {browseData.parentPath && (
                <button
                  type="button"
                  disabled={browsing}
                  onClick={() => void loadDirectory(activeMachine.id, browseData.parentPath!)}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-foreground hover:bg-accent"
                >
                  <ArrowUpIcon aria-hidden="true" className="size-3" />
                  上一级
                </button>
              )}
            </div>
            <ScrollArea className="h-48">
              {browsing ? (
                <div className="flex h-36 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
                  <span>正在读取目录...</span>
                </div>
              ) : browseData.entries.length === 0 ? (
                <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
                  当前目录下暂无子文件夹
                </div>
              ) : (
                <div className="divide-y divide-border/50 p-1">
                  {browseData.entries.map((entry) => {
                    const isSelected = pathInput.trim() === entry.path;
                    return (
                      <button
                        key={entry.path}
                        type="button"
                        onClick={() => {
                          setPathInput(entry.path);
                          void loadDirectory(activeMachine.id, entry.path);
                        }}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent/60",
                          isSelected && "bg-accent"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {entry.isGitRepo ? (
                            <FolderGit2Icon
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-emerald-600"
                            />
                          ) : (
                            <FolderIcon
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-muted-foreground"
                            />
                          )}
                          <span className="truncate font-medium text-foreground">{entry.name}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {entry.isGitRepo && (
                            <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                              Git
                            </span>
                          )}
                          {isSelected && (
                            <CheckIcon aria-hidden="true" className="size-3.5 text-foreground" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </div>
        )}

        {submitError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {submitError}
          </div>
        )}
      </DialogPanel>

      <DialogFooter>
        <DialogClose render={<Button type="button" variant="ghost" disabled={saving} />}>
          取消
        </DialogClose>
        <Button
          type="button"
          disabled={saving || !pathInput.trim()}
          onClick={() => void handleConfirmPath(pathInput.trim())}
        >
          {saving ? "应用中..." : isLockedSwitch ? "确认并新建会话" : "选择此目录"}
        </Button>
      </DialogFooter>
    </>
  );
}
