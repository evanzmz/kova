"use client";

import {
  CheckCircle2Icon,
  CheckIcon,
  ChevronRightIcon,
  CloudIcon,
  CopyIcon,
  EllipsisIcon,
  KeyRoundIcon,
  LaptopIcon,
  Loader2Icon,
  PlayIcon,
  PlusIcon,
  PowerIcon,
  RefreshCwIcon,
  ServerIcon,
  TerminalIcon,
  Trash2Icon,
  WifiIcon,
  WifiOffIcon,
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
import { Frame } from "@/components/ui/frame";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { RadioGroupPrimitive, RadioPrimitive } from "@/components/ui/radio-group";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/stores/workbench-store";
import type {
  PiRuntimeInfo,
  RuntimeMachineItem,
  RuntimeProvider,
  RuntimeTokenItem,
} from "@/types/workbench";
import { getLocalCliBrandHint, hasWorkspacePermission } from "@kova/protocol";
import { ProductBrandIcon } from "@/components/shared/brand-icons";
import { formatRelativeUpdate } from "@/lib/time-utils";

type StatusFilter = "all" | "online" | "offline";
type InstallPlatform = "unix" | "windows";
type CopiedCommandKey = "install" | "connect" | "update" | "dev" | null;

function detectDefaultInstallPlatform(): InstallPlatform {
  if (typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent)) {
    return "windows";
  }
  return "unix";
}

function providerBrandHint(provider: RuntimeProvider, piInfo: PiRuntimeInfo | null): string | null {
  if (provider === "cloud-harness") {
    return piInfo?.provider ?? piInfo?.model ?? "pi";
  }
  return getLocalCliBrandHint(provider);
}

function formatIdleTtlLabel(seconds?: number): string {
  const ttl = seconds ?? 900;
  if (ttl < 60) return `${ttl} 秒`;
  const mins = Math.round(ttl / 60);
  return `${mins} 分钟`;
}

interface RuntimesPanelProps {
  machines: RuntimeMachineItem[];
  tokens: RuntimeTokenItem[];
  piInfo: PiRuntimeInfo | null;
  embedded?: boolean;
}

export function RuntimesPanel({
  machines,
  tokens,
  piInfo,
  embedded = false,
}: RuntimesPanelProps): ReactElement {
  const currentUser = useWorkbenchStore((s) => s.currentUser);
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const rolesByWorkspace = useWorkbenchStore((s) => s.store?.rolesByWorkspace);
  const refreshRuntimes = useWorkbenchStore((s) => s.refreshRuntimes);
  const createRuntimeToken = useWorkbenchStore((s) => s.createRuntimeToken);
  const revokeRuntimeToken = useWorkbenchStore((s) => s.revokeRuntimeToken);
  const deleteRuntimeMachine = useWorkbenchStore((s) => s.deleteRuntimeMachine);
  const updateRuntimeMachineVisibility = useWorkbenchStore((s) => s.updateRuntimeMachineVisibility);
  const wakeCloudSandbox = useWorkbenchStore((s) => s.wakeCloudSandbox);
  const stopCloudSandbox = useWorkbenchStore((s) => s.stopCloudSandbox);
  const reapCloudSandboxes = useWorkbenchStore((s) => s.reapCloudSandboxes);
  const openBoardTab = useWorkbenchStore((s) => s.openBoardTab);

  const currentRole = rolesByWorkspace?.[activeWorkspaceId] ?? "member";
  const canManageAnyRuntime = hasWorkspacePermission(currentRole, "runtime:manage_any");
  const canShareMachine = hasWorkspacePermission(currentRole, "runtime:share_machine");
  const canManageAnySandbox = hasWorkspacePermission(currentRole, "sandbox:manage_any");
  const canReapSandboxes = hasWorkspacePermission(currentRole, "sandbox:reap_all");

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [reapingSandboxes, setReapingSandboxes] = useState(false);
  const [sandboxBusyId, setSandboxBusyId] = useState<string | null>(null);
  const [sandboxNotice, setSandboxNotice] = useState<string | null>(null);

  // Connect local machine modal state
  const [connectOpen, setConnectOpen] = useState(false);
  const [minting, setMinting] = useState(false);
  const [mintedToken, setMintedToken] = useState<{
    rawToken: string;
    token: RuntimeTokenItem;
  } | null>(null);
  const [installPlatform, setInstallPlatform] = useState<InstallPlatform>("unix");
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [copiedKey, setCopiedKey] = useState<CopiedCommandKey>(null);

  const filteredMachines = useMemo(() => {
    if (statusFilter === "all") return machines;
    return machines.filter((m) => m.status === statusFilter);
  }, [machines, statusFilter]);

  const cloudMachines = useMemo(
    () => filteredMachines.filter((m) => m.kind === "cloud-sandbox"),
    [filteredMachines]
  );
  const localMachines = useMemo(
    () => filteredMachines.filter((m) => m.kind === "local"),
    [filteredMachines]
  );

  const onlineTotal = useMemo(
    () => machines.filter((m) => m.status === "online").length,
    [machines]
  );

  // Live detection when a local machine registers with the minted token
  const newlyConnectedMachine = useMemo(() => {
    if (!connectOpen || !mintedToken) return null;
    return (
      machines.find(
        (m) => m.kind === "local" && m.status === "online" && m.tokenId === mintedToken.token.id
      ) ?? null
    );
  }, [connectOpen, mintedToken, machines]);

  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";

  const installCommand = useMemo(
    () =>
      installPlatform === "windows"
        ? `irm ${origin}/install.ps1 | iex`
        : `curl -fsSL ${origin}/install.sh | bash`,
    [installPlatform, origin]
  );

  const connectCommand = useMemo(() => {
    const tok = mintedToken?.rawToken ?? "<mrt_token>";
    return `kova-runtime connect --server ${origin} --token ${tok}`;
  }, [mintedToken, origin]);

  const devConnectCommand = useMemo(() => {
    const tok = mintedToken?.rawToken ?? "<mrt_token>";
    return `pnpm cli connect --server ${origin} --token ${tok}`;
  }, [mintedToken, origin]);

  const updateCommand = "kova-runtime update";

  const handleOpenConnectDialog = async (): Promise<void> => {
    setInstallPlatform(detectDefaultInstallPlatform());
    setShowMoreOptions(false);
    setConnectOpen(true);
    setCopiedKey(null);
    setMintedToken(null);
    setMinting(true);
    try {
      const created = await createRuntimeToken();
      if (created) {
        setMintedToken(created);
      }
    } finally {
      setMinting(false);
    }
  };

  const handleRefresh = async (): Promise<void> => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refreshRuntimes();
    } finally {
      setRefreshing(false);
    }
  };

  const handleCopyText = async (
    key: Exclude<CopiedCommandKey, null>,
    text: string
  ): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <section
      aria-label="运行时管理"
      className={cn(
        "flex min-w-0 flex-1 flex-col bg-background",
        embedded ? "space-y-6" : "h-full"
      )}
    >
      {/* Top Toolbar */}
      <div
        className={cn(
          "flex shrink-0 flex-wrap items-center justify-between gap-3",
          embedded ? "pb-1" : "h-12 border-b px-4"
        )}
      >
        {embedded ? (
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold text-foreground">运行时</h2>
              <Badge variant="outline" className="h-5 gap-1.5 px-2 text-[11px] font-normal">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
                {onlineTotal} 个在线
              </Badge>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              管理工作区的云端默认运行时与本机桥接节点（通过{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                @kova/runtime
              </code>{" "}
              自动探测并接入本机 Antigravity / Claude Code / Codex / Hermes / Pi / ZCode 等 31 款 AI
              CLI）。
            </p>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2.5">
            <ServerIcon aria-hidden="true" className="size-4 shrink-0 text-foreground/80" />
            <h1 className="text-sm font-semibold text-foreground">运行时</h1>
            <Badge variant="outline" className="h-5 gap-1.5 px-2 text-[11px] font-normal">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
              {onlineTotal} 个在线
            </Badge>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-2">
          <SegmentedControl
            aria-label="运行时状态筛选"
            size="sm"
            render={
              <RadioGroupPrimitive
                value={statusFilter}
                onValueChange={(val) => {
                  if (val === "all" || val === "online" || val === "offline") {
                    setStatusFilter(val);
                  }
                }}
              />
            }
          >
            <SegmentedControlItem render={<RadioPrimitive.Root value="all" />}>
              全部
            </SegmentedControlItem>
            <SegmentedControlItem render={<RadioPrimitive.Root value="online" />}>
              在线
            </SegmentedControlItem>
            <SegmentedControlItem render={<RadioPrimitive.Root value="offline" />}>
              离线
            </SegmentedControlItem>
          </SegmentedControl>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="刷新运行时状态"
            title="刷新状态"
            onClick={() => void handleRefresh()}
            className="size-7 text-muted-foreground"
          >
            <RefreshCwIcon
              aria-hidden="true"
              className={cn("size-3.5", refreshing && "animate-spin")}
            />
          </Button>

          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs"
            onClick={() => void handleOpenConnectDialog()}
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
            连接本地机器
          </Button>
        </div>
      </div>

      {/* Main Content */}
      <div className={cn(embedded ? "space-y-6" : "min-h-0 flex-1 overflow-y-auto p-5")}>
        <div className={cn("w-full space-y-6", !embedded && "mx-auto max-w-5xl")}>
          {/* Group 1: Cloud Harness Sandbox (On-Demand Docker / Podman / CubeSandbox) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <CloudIcon aria-hidden="true" className="size-3.5" />
                <span>云端 Harness（按需沙箱）</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] tabular-nums">
                  {cloudMachines.length}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground">
                  对话时按需拉起 · 挂载卷持久化会话 · 超时不活跃自动释放
                </span>
                {canReapSandboxes && activeWorkspaceId && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={reapingSandboxes}
                    className="h-6.5 gap-1 px-2 text-[11px]"
                    onClick={async () => {
                      setSandboxNotice(null);
                      setReapingSandboxes(true);
                      try {
                        const res = await reapCloudSandboxes(activeWorkspaceId);
                        if (!res.ok) {
                          setSandboxNotice(res.error ?? "回收空闲沙箱失败");
                        } else {
                          const total = (res.released ?? 0) + (res.reconciled ?? 0);
                          setSandboxNotice(
                            total > 0
                              ? `已在本工作区回收/清理 ${total} 个空闲或异常沙箱`
                              : "当前工作区暂无超时空闲沙箱"
                          );
                        }
                      } finally {
                        setReapingSandboxes(false);
                      }
                    }}
                  >
                    <RefreshCwIcon
                      aria-hidden="true"
                      className={cn("size-3", reapingSandboxes && "animate-spin")}
                    />
                    回收空闲沙箱
                  </Button>
                )}
              </div>
            </div>

            {sandboxNotice && (
              <div className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-foreground">
                {sandboxNotice}
              </div>
            )}

            <Frame>
              <Table variant="card">
                <TableHeader>
                  <TableRow>
                    <TableHead>沙箱节点</TableHead>
                    <TableHead className="w-[210px]">驱动与保活策略</TableHead>
                    <TableHead className="w-[140px]">状态</TableHead>
                    <TableHead className="w-[132px] text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cloudMachines.map((machine) => {
                    const state =
                      machine.sandboxState ?? (machine.status === "online" ? "running" : "standby");
                    const isBusy = sandboxBusyId === machine.id || state === "starting";
                    const driverLabel =
                      machine.sandboxDriver === "cubesandbox"
                        ? "CubeSandbox"
                        : machine.sandboxDriver === "docker"
                          ? "Docker"
                          : "Podman";
                    const isPeerSandbox = Boolean(
                      machine.ownerUserId &&
                      currentUser?.id &&
                      machine.ownerUserId !== currentUser.id
                    );
                    return (
                      <TableRow key={machine.id}>
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border bg-background">
                              <CloudIcon aria-hidden="true" className="size-4 text-foreground/85" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-medium text-foreground">
                                  {isPeerSandbox
                                    ? `${machine.ownerName || machine.ownerUserId} 的云端 Harness`
                                    : machine.name}
                                </span>
                                {isPeerSandbox ? (
                                  <Badge variant="outline" className="h-4.5 px-1.5 text-[10px]">
                                    成员沙箱
                                  </Badge>
                                ) : (
                                  <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                                    我的沙箱
                                  </Badge>
                                )}
                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                  {driverLabel}
                                </span>
                              </div>
                              <p className="truncate text-xs text-muted-foreground">
                                {isPeerSandbox
                                  ? `成员 ${machine.ownerName || machine.ownerUserId} 在当前工作区运行中的隔离沙箱`
                                  : "独立隔离沙箱（Pi CLI + 私有 /kova/user 与共享 /kova/workspace）"}
                              </p>
                              {machine.sandboxError && state === "error" && (
                                <p className="mt-0.5 truncate text-[11px] text-destructive">
                                  {machine.sandboxError}
                                </p>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-0.5 text-xs">
                            <div className="font-medium text-foreground/90">
                              空闲 {formatIdleTtlLabel(machine.idleTtlSeconds)} 自动释放
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {machine.lastActiveAt
                                ? `最近活跃 ${formatRelativeUpdate(machine.lastActiveAt)}`
                                : "登录待命 · 0 算力占用"}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          {state === "running" ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                              <WifiIcon aria-hidden="true" className="size-3.5" />
                              运行中
                            </span>
                          ) : state === "starting" ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                              <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                              启动中…
                            </span>
                          ) : state === "error" ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
                              <WifiOffIcon aria-hidden="true" className="size-3.5" />
                              异常
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                              <span
                                aria-hidden="true"
                                className="size-2 rounded-full bg-muted-foreground/45"
                              />
                              待命（按需拉起）
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {isPeerSandbox ? (
                            canManageAnySandbox && (
                              <Button
                                type="button"
                                size="xs"
                                variant="destructive-outline"
                                disabled={sandboxBusyId === machine.id}
                                className="h-7 gap-1 px-2.5 text-xs"
                                onClick={async () => {
                                  setSandboxNotice(null);
                                  setSandboxBusyId(machine.id);
                                  try {
                                    const res = await stopCloudSandbox(
                                      machine.workspaceId,
                                      machine.ownerUserId
                                    );
                                    if (!res.ok && res.error) setSandboxNotice(res.error);
                                  } finally {
                                    setSandboxBusyId(null);
                                  }
                                }}
                              >
                                <PowerIcon aria-hidden="true" className="size-3" />
                                强制停止
                              </Button>
                            )
                          ) : state === "running" ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={isBusy}
                              className="h-7 gap-1 px-2.5 text-xs"
                              onClick={async () => {
                                setSandboxNotice(null);
                                setSandboxBusyId(machine.id);
                                try {
                                  const res = await stopCloudSandbox(machine.workspaceId);
                                  if (!res.ok && res.error) setSandboxNotice(res.error);
                                } finally {
                                  setSandboxBusyId(null);
                                }
                              }}
                            >
                              <PowerIcon aria-hidden="true" className="size-3" />
                              释放沙箱
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={isBusy}
                              className="h-7 gap-1 px-2.5 text-xs"
                              onClick={async () => {
                                setSandboxNotice(null);
                                setSandboxBusyId(machine.id);
                                try {
                                  const res = await wakeCloudSandbox(machine.workspaceId);
                                  if (!res.ok && res.error) setSandboxNotice(res.error);
                                } finally {
                                  setSandboxBusyId(null);
                                }
                              }}
                            >
                              {isBusy ? (
                                <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
                              ) : (
                                <PlayIcon aria-hidden="true" className="size-3" />
                              )}
                              {isBusy ? "启动中" : "立即拉起"}
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {cloudMachines.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={4}
                        className="h-16 text-center text-xs text-muted-foreground"
                      >
                        当前筛选条件下无云端 Harness
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Frame>
          </div>

          {/* Group 2: Local Bridged Machines (@kova/runtime) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <LaptopIcon aria-hidden="true" className="size-3.5" />
                <span>本地桥接机器（@kova/runtime）</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] tabular-nums">
                  {localMachines.length}
                </span>
              </div>
              <span className="text-[11px] text-muted-foreground">
                自动探测本机 31 款 AI CLI 并免重启热同步，无需内网穿透
              </span>
            </div>

            {localMachines.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed bg-muted/20 px-6 py-10 text-center">
                <div className="mb-3 flex size-10 items-center justify-center rounded-xl border bg-background shadow-xs">
                  <TerminalIcon aria-hidden="true" className="size-5 text-muted-foreground" />
                </div>
                <p className="text-sm font-medium text-foreground">
                  {statusFilter === "all" ? "尚未接入本地机器" : "当前筛选条件下无本地机器"}
                </p>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                  如果你想使用自己电脑或开发机上的 Antigravity (agy)、Codex、Claude Code 或本地 Pi
                  CLI 直接读写代码仓库，两步安装 <code>kova-runtime</code> 并启动守护进程即可接入。
                </p>
                <Button
                  type="button"
                  size="sm"
                  className="mt-4 h-8 gap-1.5 text-xs"
                  onClick={() => void handleOpenConnectDialog()}
                >
                  <PlusIcon aria-hidden="true" className="size-3.5" />
                  连接本地机器
                </Button>
              </div>
            ) : (
              <Frame>
                <Table variant="card">
                  <TableHeader>
                    <TableRow>
                      <TableHead>机器</TableHead>
                      <TableHead className="w-[240px]">已探测 CLI</TableHead>
                      <TableHead className="w-[100px]">负载</TableHead>
                      <TableHead className="w-[130px] text-right">状态</TableHead>
                      <TableHead className="w-[44px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {localMachines.map((machine) => {
                      const isOnline = machine.status === "online";
                      const isOwnMachine =
                        !machine.ownerUserId ||
                        Boolean(currentUser?.id && machine.ownerUserId === currentUser.id);
                      const canDeleteMachine = canManageAnyRuntime || isOwnMachine;
                      const canToggleShare = isOwnMachine && canShareMachine;
                      return (
                        <TableRow key={machine.id}>
                          <TableCell>
                            <div className="flex items-center gap-2.5">
                              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border bg-background">
                                <LaptopIcon
                                  aria-hidden="true"
                                  className="size-3.5 text-foreground/80"
                                />
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-sm font-medium text-foreground">
                                    {machine.name}
                                  </span>
                                  <Badge
                                    variant={machine.visibility === "shared" ? "info" : "outline"}
                                    size="sm"
                                  >
                                    {machine.visibility === "shared" ? "团队共享" : "仅自己可用"}
                                  </Badge>
                                  {machine.os && (
                                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                      {machine.os}
                                      {machine.arch ? `/${machine.arch}` : ""}
                                    </span>
                                  )}
                                </div>
                                {machine.cwd && (
                                  <p className="mt-0.5 max-w-[320px] truncate font-mono text-[11px] text-muted-foreground">
                                    {machine.cwd}
                                  </p>
                                )}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            {machine.runtimes.length === 0 ? (
                              <span className="text-xs text-muted-foreground">未检测到 CLI</span>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {machine.runtimes.map((rt) => (
                                  <span
                                    key={rt.id}
                                    title={`${rt.displayName}${rt.version ? ` v${rt.version}` : ""}${rt.binaryPath ? ` (${rt.binaryPath})` : ""}`}
                                    className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground"
                                  >
                                    <ProductBrandIcon
                                      hint={providerBrandHint(rt.provider, piInfo)}
                                      className="size-3.5"
                                    />
                                    <span>{rt.displayName}</span>
                                    {rt.version && (
                                      <span className="font-mono text-[10px] text-muted-foreground">
                                        {rt.version}
                                      </span>
                                    )}
                                  </span>
                                ))}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {isOnline
                              ? machine.runningCount > 0
                                ? `运行中 ${machine.runningCount}`
                                : "全部空闲"
                              : "—"}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex flex-col items-end">
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1.5 text-xs font-medium",
                                  isOnline
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-muted-foreground"
                                )}
                              >
                                {isOnline ? (
                                  <WifiIcon aria-hidden="true" className="size-3.5" />
                                ) : (
                                  <WifiOffIcon aria-hidden="true" className="size-3.5" />
                                )}
                                {isOnline ? "在线" : "离线"}
                              </span>
                              {machine.lastSeenAt && !isOnline && (
                                <span className="text-[10.5px] text-muted-foreground">
                                  {formatRelativeUpdate(machine.lastSeenAt).replace(
                                    /^更新于\s*/,
                                    ""
                                  )}
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            {(canToggleShare || canDeleteMachine) && (
                              <Menu>
                                <MenuTrigger
                                  render={
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      aria-label="机器操作"
                                      className="size-6 text-muted-foreground"
                                    />
                                  }
                                >
                                  <EllipsisIcon aria-hidden="true" className="size-3.5" />
                                </MenuTrigger>
                                <MenuPopup align="end" className="w-40">
                                  {canToggleShare && (
                                    <MenuItem
                                      closeOnClick
                                      onClick={() =>
                                        void updateRuntimeMachineVisibility(
                                          machine.id,
                                          machine.visibility === "shared" ? "private" : "shared"
                                        )
                                      }
                                    >
                                      {machine.visibility === "shared"
                                        ? "设为仅自己可用"
                                        : "设为团队共享"}
                                    </MenuItem>
                                  )}
                                  {canDeleteMachine && (
                                    <MenuItem
                                      closeOnClick
                                      variant="destructive"
                                      onClick={() => void deleteRuntimeMachine(machine.id)}
                                    >
                                      <Trash2Icon aria-hidden="true" className="size-3.5" />
                                      移除机器
                                    </MenuItem>
                                  )}
                                </MenuPopup>
                              </Menu>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Frame>
            )}
          </div>

          {/* Group 3: Active Connection Tokens */}
          {tokens.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
                <KeyRoundIcon aria-hidden="true" className="size-3.5" />
                <span>有效连接凭证</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] tabular-nums">
                  {tokens.length}
                </span>
              </div>

              <Frame>
                <Table variant="card">
                  <TableHeader>
                    <TableRow>
                      <TableHead>备注</TableHead>
                      <TableHead className="w-[150px]">前缀</TableHead>
                      <TableHead className="w-[160px]">最近使用</TableHead>
                      <TableHead className="w-[80px] text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {tokens.map((tok) => {
                      const isOwnToken =
                        !tok.ownerUserId ||
                        Boolean(currentUser?.id && tok.ownerUserId === currentUser.id);
                      const canRevoke = canManageAnyRuntime || isOwnToken;
                      return (
                        <TableRow key={tok.id}>
                          <TableCell className="text-xs font-medium text-foreground">
                            {tok.name}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {tok.tokenPrefix}••••
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {tok.lastUsedAt
                              ? formatRelativeUpdate(tok.lastUsedAt).replace(/^更新于\s*/, "")
                              : "未使用"}
                          </TableCell>
                          <TableCell className="text-right">
                            {canRevoke ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="h-6 px-2 text-xs text-muted-foreground hover:text-destructive"
                                onClick={() => void revokeRuntimeToken(tok.id)}
                              >
                                吊销
                              </Button>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Frame>
            </div>
          )}
        </div>
      </div>

      {/* Connect Local Machine Dialog (with live Redis detection) */}
      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogPopup className="sm:max-w-lg">
          {newlyConnectedMachine ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <CheckCircle2Icon aria-hidden="true" className="size-5 text-emerald-600" />
                  <span>本地机器连接成功</span>
                </DialogTitle>
                <DialogDescription>
                  「{newlyConnectedMachine.name}」已通过 @kova/runtime
                  上线，现在可以在任务私聊中直接选用它的本地 AI CLI。
                </DialogDescription>
              </DialogHeader>
              <DialogPanel className="space-y-3">
                <div className="rounded-xl border bg-muted/30 p-3.5">
                  <div className="text-xs font-medium text-foreground">已探测到的本地工具：</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {newlyConnectedMachine.runtimes.map((rt) => (
                      <span
                        key={rt.id}
                        className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-foreground"
                      >
                        <ProductBrandIcon
                          hint={providerBrandHint(rt.provider, piInfo)}
                          className="size-3.5"
                        />
                        <span>{rt.displayName}</span>
                        {rt.version && (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            v{rt.version}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              </DialogPanel>
              <DialogFooter>
                <DialogClose render={<Button type="button" variant="outline" />}>
                  留在运行时页
                </DialogClose>
                <Button
                  type="button"
                  onClick={() => {
                    setConnectOpen(false);
                    openBoardTab();
                  }}
                >
                  前往任务看板体验
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>添加机器</DialogTitle>
                <DialogDescription>
                  在要添加的机器上运行这两条命令。守护进程一上线，这里就会自动识别。
                </DialogDescription>
              </DialogHeader>
              <DialogPanel className="space-y-4">
                {/* Step 1: Install Kova CLI */}
                <div className="space-y-2.5">
                  <div className="text-sm font-medium text-foreground">1. 安装 Kova CLI</div>
                  <SegmentedControl
                    aria-label="选择操作系统"
                    size="sm"
                    render={
                      <RadioGroupPrimitive
                        value={installPlatform}
                        onValueChange={(val) => {
                          if (val === "unix" || val === "windows") {
                            setInstallPlatform(val);
                          }
                        }}
                      />
                    }
                  >
                    <SegmentedControlItem render={<RadioPrimitive.Root value="unix" />}>
                      macOS / Linux
                    </SegmentedControlItem>
                    <SegmentedControlItem render={<RadioPrimitive.Root value="windows" />}>
                      Windows
                    </SegmentedControlItem>
                  </SegmentedControl>

                  <div className="flex items-start gap-2.5 rounded-xl bg-muted/60 px-3.5 py-3 font-mono text-xs text-foreground">
                    <TerminalIcon
                      aria-hidden="true"
                      className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    />
                    <code className="min-w-0 flex-1 break-all whitespace-pre-wrap">
                      {installCommand}
                    </code>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="复制安装命令"
                      onClick={() => void handleCopyText("install", installCommand)}
                      className="size-6 shrink-0"
                    >
                      {copiedKey === "install" ? (
                        <CheckIcon aria-hidden="true" className="size-3.5 text-emerald-600" />
                      ) : (
                        <CopyIcon aria-hidden="true" className="size-3.5" />
                      )}
                    </Button>
                  </div>
                </div>

                {/* Step 2: Start Daemon */}
                <div className="space-y-2">
                  <div className="text-sm font-medium text-foreground">2. 启动守护进程</div>
                  {minting ? (
                    <div className="flex h-14 items-center justify-center gap-2 rounded-xl bg-muted/60 text-xs text-muted-foreground">
                      <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
                      正在生成专属连接凭证...
                    </div>
                  ) : (
                    <div className="flex items-start gap-2.5 rounded-xl bg-muted/60 px-3.5 py-3 font-mono text-xs text-foreground">
                      <TerminalIcon
                        aria-hidden="true"
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                      />
                      <code className="min-w-0 flex-1 break-all whitespace-pre-wrap">
                        {connectCommand}
                      </code>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label="复制启动命令"
                        onClick={() => void handleCopyText("connect", connectCommand)}
                        className="size-6 shrink-0"
                      >
                        {copiedKey === "connect" ? (
                          <CheckIcon aria-hidden="true" className="size-3.5 text-emerald-600" />
                        ) : (
                          <CopyIcon aria-hidden="true" className="size-3.5" />
                        )}
                      </Button>
                    </div>
                  )}
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    会自动探测本机 31 款 AI CLI 并保持后台连接，后续版本更新时自动同步。
                  </p>
                </div>

                {/* Live Listening Status */}
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs"
                >
                  <span className="relative inline-flex shrink-0" aria-hidden="true">
                    <span className="absolute inline-flex size-2 animate-ping rounded-full bg-emerald-500 opacity-65" />
                    <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
                  </span>
                  <span className="font-medium text-foreground">等待你的机器上线</span>
                </div>

                {/* Collapsible Advanced / Update / Local Dev Options */}
                <div className="rounded-xl border border-dashed">
                  <button
                    type="button"
                    onClick={() => setShowMoreOptions((prev) => !prev)}
                    aria-expanded={showMoreOptions}
                    className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <ChevronRightIcon
                      aria-hidden="true"
                      className={cn(
                        "size-3.5 shrink-0 transition-transform",
                        showMoreOptions && "rotate-90"
                      )}
                    />
                    <span>升级 CLI、指定工作目录或仓库开发模式？</span>
                  </button>

                  {showMoreOptions && (
                    <div className="space-y-3 border-t border-dashed px-3.5 py-3 text-xs text-muted-foreground">
                      <div className="space-y-1.5">
                        <div className="font-medium text-foreground">自动更新 & 手动升级</div>
                        <p className="leading-relaxed">
                          每次启动或运行空闲时会自动与服务端校验哈希并热更新；也可以随时手动执行升级（或重跑第一步覆盖安装）：
                        </p>
                        <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-2 font-mono text-[11px] text-foreground">
                          <code className="min-w-0 flex-1 truncate">{updateCommand}</code>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label="复制升级命令"
                            onClick={() => void handleCopyText("update", updateCommand)}
                            className="size-5 shrink-0"
                          >
                            {copiedKey === "update" ? (
                              <CheckIcon aria-hidden="true" className="size-3 text-emerald-600" />
                            ) : (
                              <CopyIcon aria-hidden="true" className="size-3" />
                            )}
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="font-medium text-foreground">常用启动参数</div>
                        <p className="leading-relaxed">
                          附加 <code>--cwd /path/to/repo</code> 指定工作目录，附加{" "}
                          <code>--name 机器名</code> 自定义展示名称。凭证仅展示一次，可随时吊销。
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="font-medium text-foreground">本仓库开发直连</div>
                        <div className="flex items-start gap-2 rounded-lg bg-muted/60 px-2.5 py-2 font-mono text-[11px] text-foreground">
                          <code className="min-w-0 flex-1 break-all whitespace-pre-wrap">
                            {devConnectCommand}
                          </code>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label="复制开发直连命令"
                            onClick={() => void handleCopyText("dev", devConnectCommand)}
                            className="size-5 shrink-0"
                          >
                            {copiedKey === "dev" ? (
                              <CheckIcon aria-hidden="true" className="size-3 text-emerald-600" />
                            ) : (
                              <CopyIcon aria-hidden="true" className="size-3" />
                            )}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </DialogPanel>
              <DialogFooter>
                <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
              </DialogFooter>
            </>
          )}
        </DialogPopup>
      </Dialog>
    </section>
  );
}
