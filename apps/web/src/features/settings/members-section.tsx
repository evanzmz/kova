"use client";

import {
  ArrowUpDownIcon,
  CheckIcon,
  CopyIcon,
  LinkIcon,
  Loader2Icon,
  LogOutIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UserMinusIcon,
  UsersIcon,
} from "lucide-react";
import { type ReactElement, useCallback, useEffect, useState } from "react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/stores/workbench";
import {
  hasWorkspacePermission,
  type AuthUser,
  type WorkspaceInviteItem,
  type WorkspaceMemberItem,
  type WorkspaceRole,
} from "@kova/protocol";

interface MembersSectionProps {
  workspaceId: string;
  workspaceName: string;
  currentUser: AuthUser | null;
}

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "所有者",
  admin: "管理员",
  member: "成员",
};

const INVITE_ROLE_ITEMS = [
  { value: "member", label: "普通成员" },
  { value: "admin", label: "管理员" },
] as const;

const EXPIRY_ITEMS = [
  { value: "7", label: "7 天有效" },
  { value: "30", label: "30 天有效" },
  { value: "0", label: "永不过期" },
] as const;

function formatShortDate(iso?: string): string {
  if (!iso) return "永不过期";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

export function MembersSection({
  workspaceId,
  workspaceName,
  currentUser,
}: MembersSectionProps): ReactElement {
  const [data, setData] = useState<{
    loadedForWorkspaceId: string | null;
    members: WorkspaceMemberItem[];
    invites: WorkspaceInviteItem[];
    currentRole: WorkspaceRole;
    error: string | null;
  }>({
    loadedForWorkspaceId: null,
    members: [],
    invites: [],
    currentRole: "member",
    error: null,
  });

  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [expiresInDays, setExpiresInDays] = useState<string>("7");
  const [maxUsesInput, setMaxUsesInput] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const updateWorkspaceMemberRole = useWorkbenchStore((s) => s.updateWorkspaceMemberRole);
  const removeWorkspaceMember = useWorkbenchStore((s) => s.removeWorkspaceMember);

  const loadMembers = useCallback(async (wsId: string): Promise<void> => {
    try {
      const response = await fetch(`/api/workspaces/${encodeURIComponent(wsId)}/members`, {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        members?: WorkspaceMemberItem[];
        invites?: WorkspaceInviteItem[];
        currentRole?: WorkspaceRole;
        error?: string;
      };
      if (!response.ok) {
        setData((prev) => ({
          ...prev,
          loadedForWorkspaceId: wsId,
          error: payload.error ?? "加载成员列表失败",
        }));
        return;
      }
      setData({
        loadedForWorkspaceId: wsId,
        members: payload.members ?? [],
        invites: payload.invites ?? [],
        currentRole: payload.currentRole ?? "member",
        error: null,
      });
    } catch (err) {
      setData((prev) => ({
        ...prev,
        loadedForWorkspaceId: wsId,
        error: err instanceof Error ? err.message : "网络请求失败",
      }));
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/members`, {
      cache: "no-store",
    })
      .then(async (res) => ({
        ok: res.ok,
        payload: (await res.json().catch(() => ({}))) as {
          members?: WorkspaceMemberItem[];
          invites?: WorkspaceInviteItem[];
          currentRole?: WorkspaceRole;
          error?: string;
        },
      }))
      .then(({ ok, payload }) => {
        if (!active) return;
        if (!ok) {
          setData((prev) => ({
            ...prev,
            loadedForWorkspaceId: workspaceId,
            error: payload.error ?? "加载成员列表失败",
          }));
          return;
        }
        setData({
          loadedForWorkspaceId: workspaceId,
          members: payload.members ?? [],
          invites: payload.invites ?? [],
          currentRole: payload.currentRole ?? "member",
          error: null,
        });
      })
      .catch(() => {
        if (!active) return;
        setData((prev) => ({
          ...prev,
          loadedForWorkspaceId: workspaceId,
          error: "加载成员列表失败",
        }));
      });

    return () => {
      active = false;
    };
  }, [workspaceId]);

  const loading = data.loadedForWorkspaceId !== workspaceId;
  const canManageInvites = hasWorkspacePermission(data.currentRole, "member:invite_member");
  const canInviteAdmin = hasWorkspacePermission(data.currentRole, "member:invite_admin");
  const availableInviteRoleItems = canInviteAdmin
    ? INVITE_ROLE_ITEMS
    : INVITE_ROLE_ITEMS.filter((item) => item.value === "member");
  const effectiveInviteRole: "member" | "admin" =
    canInviteAdmin && inviteRole === "admin" ? "admin" : "member";

  const handleToggleMemberRole = async (member: WorkspaceMemberItem): Promise<void> => {
    if (busyMemberId || member.role === "owner") return;
    const nextRole = member.role === "admin" ? "member" : "admin";
    setBusyMemberId(member.userId);
    setActionError(null);
    try {
      const res = await updateWorkspaceMemberRole(workspaceId, member.userId, nextRole);
      if (!res.ok) {
        setActionError(res.error ?? "变更成员角色失败");
      } else {
        await loadMembers(workspaceId);
      }
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleRemoveOrLeaveMember = async (member: WorkspaceMemberItem): Promise<void> => {
    if (busyMemberId || member.role === "owner") return;
    setBusyMemberId(member.userId);
    setActionError(null);
    try {
      const res = await removeWorkspaceMember(workspaceId, member.userId);
      if (!res.ok) {
        setActionError(res.error ?? "操作失败");
      } else if (member.userId !== currentUser?.id) {
        await loadMembers(workspaceId);
      }
    } finally {
      setBusyMemberId(null);
    }
  };

  const buildInviteUrl = (code: string): string => {
    if (typeof window === "undefined") return `/invite/${code}`;
    return `${window.location.origin}/invite/${code}`;
  };

  const handleCopyLink = async (invite: WorkspaceInviteItem): Promise<void> => {
    try {
      await navigator.clipboard.writeText(buildInviteUrl(invite.code));
      setCopiedId(invite.id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === invite.id ? null : prev));
      }, 2000);
    } catch {
      setActionError("复制失败，请手动选中邀请链接复制");
    }
  };

  const handleCreateInvite = async (): Promise<void> => {
    if (creating) return;
    setCreating(true);
    setActionError(null);
    try {
      const days = Number.parseInt(expiresInDays, 10);
      const maxUsesParsed = maxUsesInput.trim() ? Number.parseInt(maxUsesInput.trim(), 10) : null;
      const response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: inviteRole,
          expiresInDays: days > 0 ? days : null,
          maxUses:
            typeof maxUsesParsed === "number" && Number.isFinite(maxUsesParsed) && maxUsesParsed > 0
              ? maxUsesParsed
              : null,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        invite?: WorkspaceInviteItem;
        error?: string;
      };
      if (!response.ok || !payload.invite) {
        setActionError(payload.error ?? "创建邀请链接失败");
        return;
      }
      const createdInvite = payload.invite;
      setData((prev) => ({
        ...prev,
        invites: [createdInvite, ...prev.invites],
      }));
      setMaxUsesInput("");
      void handleCopyLink(createdInvite);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "创建邀请链接失败");
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeInvite = async (inviteId: string): Promise<void> => {
    if (revokingId) return;
    setRevokingId(inviteId);
    setActionError(null);
    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/invites/${encodeURIComponent(inviteId)}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setActionError(payload.error ?? "吊销邀请链接失败");
        return;
      }
      setData((prev) => ({
        ...prev,
        invites: prev.invites.filter((item) => item.id !== inviteId),
      }));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "吊销邀请链接失败");
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">成员与邀请</h2>
            <Badge variant="outline" size="sm">
              {workspaceName}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            管理「{workspaceName}」的团队成员与邀请链接。团队成员共享群聊、任务看板与工作区文件。
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => void loadMembers(workspaceId)}
          className="gap-1.5"
        >
          <RefreshCwIcon aria-hidden="true" className={cn("size-3", loading && "animate-spin")} />
          <span>刷新</span>
        </Button>
      </div>

      {/* Isolation Callout */}
      <div className="flex items-start gap-2.5 rounded-xl border bg-muted/30 px-4 py-3 text-xs">
        <ShieldCheckIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
        />
        <div className="space-y-0.5 leading-relaxed text-muted-foreground">
          <p className="font-medium text-foreground">多用户租户隔离已启用</p>
          <p>
            群聊讨论、任务看板与工作区文件在团队成员间实时同步；每位成员的{" "}
            <span className="font-medium text-foreground">kova Super Agent 专属会话</span> 与{" "}
            <span className="font-medium text-foreground">云端 Harness 沙箱容器</span>{" "}
            按个人身份完全隔离，互不可见。
          </p>
        </div>
      </div>

      {data.error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
          {data.error}
        </div>
      )}

      {/* Members List */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <UsersIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <span>工作区成员 ({data.members.length})</span>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border bg-card">
          {loading ? (
            <div className="flex items-center justify-center py-10 text-xs text-muted-foreground">
              <Loader2Icon aria-hidden="true" className="mr-2 size-4 animate-spin" />
              正在加载成员列表…
            </div>
          ) : data.members.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">暂无成员记录</div>
          ) : (
            <div className="divide-y">
              {data.members.map((member) => {
                const isMe = currentUser?.id === member.userId;
                return (
                  <div
                    key={member.userId}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <UserAvatar
                        name={member.name}
                        avatar={member.avatar}
                        avatarText={member.avatarText}
                        avatarTone={member.avatarTone}
                        decorative
                        className="size-8 shrink-0"
                        fallbackClassName="text-xs"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {member.name}
                          </span>
                          <span className="truncate font-mono text-[11px] text-muted-foreground">
                            @{member.handle}
                          </span>
                          {isMe && (
                            <Badge variant="secondary" size="sm">
                              我
                            </Badge>
                          )}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {member.email || `@${member.handle}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="hidden text-[11px] text-muted-foreground sm:inline">
                        加入于 {formatShortDate(member.joinedAt)}
                      </span>
                      <Badge
                        variant={
                          member.role === "owner"
                            ? "default"
                            : member.role === "admin"
                              ? "info"
                              : "outline"
                        }
                        size="sm"
                      >
                        {ROLE_LABELS[member.role]}
                      </Badge>
                      {!isMe &&
                        member.role === "member" &&
                        hasWorkspacePermission(data.currentRole, "member:promote_admin") && (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={busyMemberId === member.userId}
                            onClick={() => void handleToggleMemberRole(member)}
                            className="gap-1"
                          >
                            <ArrowUpDownIcon aria-hidden="true" className="size-3" />
                            <span>设为管理员</span>
                          </Button>
                        )}
                      {!isMe &&
                        member.role === "admin" &&
                        hasWorkspacePermission(data.currentRole, "member:demote_admin") && (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={busyMemberId === member.userId}
                            onClick={() => void handleToggleMemberRole(member)}
                            className="gap-1"
                          >
                            <ArrowUpDownIcon aria-hidden="true" className="size-3" />
                            <span>降为成员</span>
                          </Button>
                        )}
                      {!isMe &&
                        member.role !== "owner" &&
                        hasWorkspacePermission(
                          data.currentRole,
                          member.role === "admin" ? "member:remove_admin" : "member:remove_member"
                        ) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled={busyMemberId === member.userId}
                            onClick={() => void handleRemoveOrLeaveMember(member)}
                            className="gap-1 text-muted-foreground hover:text-destructive"
                          >
                            <UserMinusIcon aria-hidden="true" className="size-3" />
                            <span>移除</span>
                          </Button>
                        )}
                      {isMe && member.role !== "owner" && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={busyMemberId === member.userId}
                          onClick={() => void handleRemoveOrLeaveMember(member)}
                          className="gap-1 text-muted-foreground hover:text-destructive"
                        >
                          <LogOutIcon aria-hidden="true" className="size-3" />
                          <span>退出工作区</span>
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Invites Section */}
      <div className="space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <LinkIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
          <span>团队邀请链接</span>
        </div>

        {!canManageInvites ? (
          <div className="rounded-xl border border-dashed px-4 py-4 text-xs text-muted-foreground">
            当前身份为「{ROLE_LABELS[data.currentRole]}
            」，仅工作区所有者或管理员可生成和管理邀请链接。
          </div>
        ) : (
          <div className="space-y-3 rounded-xl border bg-card p-4">
            {/* Create Invite Controls */}
            <div className="flex flex-wrap items-end gap-2.5">
              <div className="w-36 space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">受邀角色</label>
                <Select
                  items={availableInviteRoleItems}
                  value={effectiveInviteRole}
                  disabled={!canInviteAdmin}
                  onValueChange={(val) => {
                    if (val === "member" || (val === "admin" && canInviteAdmin)) {
                      setInviteRole(val);
                    }
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {availableInviteRoleItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>

              <div className="w-36 space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">有效期</label>
                <Select
                  items={EXPIRY_ITEMS}
                  value={expiresInDays}
                  onValueChange={(val) => {
                    if (val) setExpiresInDays(val);
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {EXPIRY_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>

              <div className="w-28 space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  次数上限（选填）
                </label>
                <Input
                  type="number"
                  min={1}
                  max={1000}
                  value={maxUsesInput}
                  onChange={(e) => setMaxUsesInput(e.target.value)}
                  placeholder="不限"
                  className="h-7 text-xs"
                />
              </div>

              <Button
                type="button"
                size="sm"
                disabled={creating}
                onClick={() => void handleCreateInvite()}
                className="h-7 gap-1.5 text-xs"
              >
                {creating ? (
                  <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <PlusIcon aria-hidden="true" className="size-3.5" />
                )}
                <span>生成邀请链接</span>
              </Button>
            </div>

            {actionError && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {actionError}
              </div>
            )}

            {/* Active Invites List */}
            {data.invites.length === 0 ? (
              <div className="rounded-lg border border-dashed py-5 text-center text-xs text-muted-foreground">
                暂无生效中的邀请链接，点击上方「生成邀请链接」即可邀请同事加入
              </div>
            ) : (
              <div className="divide-y rounded-lg border">
                {data.invites.map((invite) => {
                  const fullUrl = buildInviteUrl(invite.code);
                  const isCopied = copiedId === invite.id;
                  const isRevoking = revokingId === invite.id;

                  return (
                    <div
                      key={invite.id}
                      className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <code className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                            {fullUrl}
                          </code>
                          <Badge variant="outline" size="sm">
                            {ROLE_LABELS[invite.role]}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                          <span>
                            已使用 {invite.useCount}
                            {invite.maxUses ? ` / ${invite.maxUses}` : ""} 次
                          </span>
                          <span>
                            {invite.expiresAt
                              ? `过期时间：${formatShortDate(invite.expiresAt)}`
                              : "永不过期"}
                          </span>
                          {invite.createdByName && <span>创建人：{invite.createdByName}</span>}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => void handleCopyLink(invite)}
                          className="gap-1"
                        >
                          {isCopied ? (
                            <>
                              <CheckIcon
                                aria-hidden="true"
                                className="size-3 text-emerald-600 dark:text-emerald-400"
                              />
                              <span>已复制</span>
                            </>
                          ) : (
                            <>
                              <CopyIcon aria-hidden="true" className="size-3" />
                              <span>复制链接</span>
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={isRevoking}
                          onClick={() => void handleRevokeInvite(invite.id)}
                          className="gap-1 text-muted-foreground hover:text-destructive"
                        >
                          {isRevoking ? (
                            <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
                          ) : (
                            <Trash2Icon aria-hidden="true" className="size-3" />
                          )}
                          <span>吊销</span>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
