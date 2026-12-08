"use client";

import {
  AlertTriangleIcon,
  ArrowRightLeftIcon,
  BotIcon,
  CheckIcon,
  Loader2Icon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { type FormEvent, type ReactElement, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import {
  hasWorkspacePermission,
  type AuthUser,
  type WorkspaceMemberItem,
  type WorkspaceRole,
} from "@kova/protocol";
import type { CustomAgentItem, Workspace } from "@/types/workbench";

interface WorkspaceSectionProps {
  workspace: Workspace;
  currentRole: WorkspaceRole;
  currentUser: AuthUser | null;
  members: WorkspaceMemberItem[];
  customAgents: CustomAgentItem[];
  workspaceCount: number;
  onUpdateWorkspace: (
    workspaceId: string,
    patch: { name?: string; keyPrefix?: string; description?: string | null }
  ) => Promise<{ ok: boolean; workspace?: Workspace; error?: string }>;
  onDeleteWorkspace: (workspaceId: string) => Promise<{ ok: boolean; error?: string }>;
  onTransferOwnership: (
    workspaceId: string,
    targetUserId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onLeaveWorkspace: (
    workspaceId: string,
    userId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onReviewAgentShare: (
    agentId: string,
    decision: "approve" | "reject",
    reason?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onUnshareAgent: (agentId: string) => Promise<{ ok: boolean; error?: string }>;
}

export function WorkspaceSection({
  workspace,
  currentRole,
  currentUser,
  members,
  customAgents,
  workspaceCount,
  onUpdateWorkspace,
  onDeleteWorkspace,
  onTransferOwnership,
  onLeaveWorkspace,
  onReviewAgentShare,
  onUnshareAgent,
}: WorkspaceSectionProps): ReactElement {
  const canUpdate = hasWorkspacePermission(currentRole, "workspace:update");
  const canReviewAgents = hasWorkspacePermission(currentRole, "agent:review_share");
  const canTransfer = hasWorkspacePermission(currentRole, "workspace:transfer");
  const canDelete = hasWorkspacePermission(currentRole, "workspace:delete");

  const [name, setName] = useState(workspace.name);
  const [keyPrefix, setKeyPrefix] = useState(workspace.keyPrefix);
  const [description, setDescription] = useState(workspace.description ?? "");
  const [savingInfo, setSavingInfo] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [busyAgentId, setBusyAgentId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<CustomAgentItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const [transferUserId, setTransferUserId] = useState("");
  const [transferConfirmOpen, setTransferConfirmOpen] = useState(false);
  const [transferring, setTransferring] = useState(false);

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingWs, setDeletingWs] = useState(false);

  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const pendingAgents = customAgents.filter((a) => a.shareStatus === "pending");
  const sharedAgents = customAgents.filter(
    (a) => a.shareStatus === "approved" && Boolean(a.createdByUserId)
  );
  const transferCandidates = members.filter(
    (m) => m.userId !== currentUser?.id && m.role !== "owner"
  );

  const handleSaveInfo = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!canUpdate || savingInfo) return;
    setSavingInfo(true);
    setNotice(null);
    try {
      const res = await onUpdateWorkspace(workspace.id, {
        name: name.trim(),
        keyPrefix: keyPrefix.trim().toUpperCase(),
        description: description.trim() || null,
      });
      if (!res.ok) {
        setNotice({ tone: "error", text: res.error ?? "保存工作区信息失败" });
        return;
      }
      setNotice({ tone: "ok", text: "工作区基本设置已保存。" });
    } finally {
      setSavingInfo(false);
    }
  };

  const handleApproveAgent = async (agent: CustomAgentItem): Promise<void> => {
    if (busyAgentId) return;
    setBusyAgentId(agent.id);
    setNotice(null);
    try {
      const res = await onReviewAgentShare(agent.id, "approve");
      setNotice(
        res.ok
          ? { tone: "ok", text: `已批准分享智能体「${agent.name}」，全工作区成员现可使用。` }
          : { tone: "error", text: res.error ?? "批准分享失败" }
      );
    } finally {
      setBusyAgentId(null);
    }
  };

  const handleRejectAgent = async (): Promise<void> => {
    if (!rejectTarget || busyAgentId) return;
    setBusyAgentId(rejectTarget.id);
    setNotice(null);
    try {
      const res = await onReviewAgentShare(
        rejectTarget.id,
        "reject",
        rejectReason.trim() || undefined
      );
      if (res.ok) {
        setNotice({ tone: "ok", text: `已拒绝「${rejectTarget.name}」的公开分享申请。` });
        setRejectTarget(null);
        setRejectReason("");
      } else {
        setNotice({ tone: "error", text: res.error ?? "操作失败" });
      }
    } finally {
      setBusyAgentId(null);
    }
  };

  const handleUnshare = async (agent: CustomAgentItem): Promise<void> => {
    if (busyAgentId) return;
    setBusyAgentId(agent.id);
    setNotice(null);
    try {
      const res = await onUnshareAgent(agent.id);
      setNotice(
        res.ok
          ? { tone: "ok", text: `已收回「${agent.name}」的工作区共享权限并恢复仅创建人可见。` }
          : { tone: "error", text: res.error ?? "收回共享失败" }
      );
    } finally {
      setBusyAgentId(null);
    }
  };

  const handleConfirmTransfer = async (): Promise<void> => {
    if (!transferUserId || transferring) return;
    setTransferring(true);
    setNotice(null);
    try {
      const res = await onTransferOwnership(workspace.id, transferUserId);
      if (res.ok) {
        setTransferConfirmOpen(false);
        setTransferUserId("");
        setNotice({ tone: "ok", text: "工作区所有权已转让。" });
      } else {
        setNotice({ tone: "error", text: res.error ?? "转让所有权失败" });
      }
    } finally {
      setTransferring(false);
    }
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (deletingWs || deleteConfirmText.trim() !== workspace.name) return;
    setDeletingWs(true);
    setNotice(null);
    try {
      const res = await onDeleteWorkspace(workspace.id);
      if (!res.ok) {
        setNotice({ tone: "error", text: res.error ?? "删除工作区失败" });
      } else {
        setDeleteConfirmOpen(false);
      }
    } finally {
      setDeletingWs(false);
    }
  };

  const handleConfirmLeave = async (): Promise<void> => {
    if (!currentUser || leaving) return;
    setLeaving(true);
    setNotice(null);
    try {
      const res = await onLeaveWorkspace(workspace.id, currentUser.id);
      if (!res.ok) {
        setNotice({ tone: "error", text: res.error ?? "退出工作区失败" });
      } else {
        setLeaveConfirmOpen(false);
      }
    } finally {
      setLeaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">工作区与审批</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          管理工作区基本信息、审核成员提交的自定义智能体分享申请，以及工作区所有权与生命周期操作。
        </p>
      </div>

      {notice && (
        <div
          className={
            notice.tone === "ok"
              ? "rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
              : "rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
          }
        >
          {notice.text}
        </div>
      )}

      {/* Workspace Info */}
      <Form onSubmit={handleSaveInfo} className="space-y-4 rounded-xl border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-foreground">工作区基本信息</div>
          {!canUpdate && (
            <Badge variant="outline" size="sm">
              仅管理员或所有者可编辑
            </Badge>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field className="sm:col-span-2">
            <FieldLabel>工作区名称</FieldLabel>
            <Input
              value={name}
              disabled={!canUpdate}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：Kova Core"
              required
            />
          </Field>

          <Field>
            <FieldLabel>任务编号前缀</FieldLabel>
            <Input
              value={keyPrefix}
              disabled={!canUpdate}
              maxLength={4}
              onChange={(e) => setKeyPrefix(e.target.value.toUpperCase())}
              placeholder="KV"
              className="font-mono uppercase"
              required
            />
            <FieldDescription>2~4 位字母数字</FieldDescription>
          </Field>
        </div>

        <Field>
          <FieldLabel>工作区简介</FieldLabel>
          <Textarea
            value={description}
            disabled={!canUpdate}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="说明团队职责、协作约定或主要项目背景..."
            className="min-h-16"
          />
        </Field>

        {canUpdate && (
          <div className="flex justify-end">
            <Button
              type="submit"
              size="sm"
              disabled={savingInfo || !name.trim()}
              className="gap-1.5"
            >
              {savingInfo ? (
                <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <SaveIcon aria-hidden="true" className="size-3.5" />
              )}
              <span>保存设置</span>
            </Button>
          </div>
        )}
      </Form>

      {/* Custom Agent Share Approval Queue */}
      {canReviewAgents && (
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <BotIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              <span>自定义智能体共享审批</span>
            </div>
            {pendingAgents.length > 0 && (
              <Badge variant="warning" size="sm">
                {pendingAgents.length} 个待审批
              </Badge>
            )}
          </div>

          {pendingAgents.length === 0 ? (
            <div className="rounded-lg border border-dashed px-3.5 py-4 text-xs text-muted-foreground">
              当前没有待审批的智能体分享申请。成员创建的自定义智能体默认为私有，申请分享后会在此显示。
            </div>
          ) : (
            <div className="divide-y rounded-lg border">
              {pendingAgents.map((agent) => (
                <div
                  key={agent.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-foreground">
                        {agent.name}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        @{agent.handle}
                      </span>
                      <Badge variant="warning" size="sm">
                        待审批
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      申请者：{agent.createdByName || "成员"} · {agent.role || "自定义智能体"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      disabled={busyAgentId === agent.id}
                      onClick={() => void handleApproveAgent(agent)}
                      className="gap-1"
                    >
                      {busyAgentId === agent.id ? (
                        <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
                      ) : (
                        <CheckIcon aria-hidden="true" className="size-3" />
                      )}
                      <span>批准分享</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={busyAgentId === agent.id}
                      onClick={() => {
                        setRejectTarget(agent);
                        setRejectReason("");
                      }}
                      className="gap-1"
                    >
                      <XIcon aria-hidden="true" className="size-3" />
                      <span>拒绝</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {sharedAgents.length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="text-[11px] font-medium text-muted-foreground">
                已公开共享的成员智能体 ({sharedAgents.length})
              </div>
              <div className="divide-y rounded-lg border">
                {sharedAgents.map((agent) => (
                  <div
                    key={agent.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium text-foreground">
                          {agent.name}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          @{agent.handle}
                        </span>
                        <Badge variant="success" size="sm">
                          已共享
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        创建者：{agent.createdByName || "成员"}
                      </p>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={busyAgentId === agent.id}
                      onClick={() => void handleUnshare(agent)}
                      className="gap-1 text-muted-foreground hover:text-foreground"
                    >
                      <RotateCcwIcon aria-hidden="true" className="size-3" />
                      <span>收回共享</span>
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Ownership & Lifecycle Danger Zone */}
      <div className="space-y-4 rounded-xl border border-destructive/25 bg-destructive/5 p-4">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-destructive">
          <AlertTriangleIcon aria-hidden="true" className="size-3.5" />
          <span>所有权与生命周期管理</span>
        </div>

        {canTransfer && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-foreground">转让工作区所有权</div>
              <p className="text-[11px] text-muted-foreground">
                将所有者身份移交给其他工作区成员，原所有者将降为管理员。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-44">
                <Select
                  items={transferCandidates.map((m) => ({
                    value: m.userId,
                    label: `${m.name} (@${m.handle})`,
                  }))}
                  value={transferUserId}
                  onValueChange={(v) => setTransferUserId(String(v ?? ""))}
                  disabled={transferCandidates.length === 0}
                >
                  <SelectTrigger size="sm">
                    <SelectValue
                      placeholder={
                        transferCandidates.length === 0 ? "暂无可转让成员" : "选择接任成员"
                      }
                    />
                  </SelectTrigger>
                  <SelectPopup>
                    {transferCandidates.map((m) => (
                      <SelectItem key={m.userId} value={m.userId}>
                        {m.name} (@{m.handle})
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!transferUserId}
                onClick={() => setTransferConfirmOpen(true)}
                className="gap-1"
              >
                <ArrowRightLeftIcon aria-hidden="true" className="size-3.5" />
                <span>转让</span>
              </Button>
            </div>
          </div>
        )}

        {canDelete ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-foreground">删除此工作区</div>
              <p className="text-[11px] text-muted-foreground">
                永久删除工作区内的群聊、任务、模型服务商与文件元数据，操作不可撤销。
              </p>
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={workspaceCount <= 1}
              onClick={() => {
                setDeleteConfirmText("");
                setDeleteConfirmOpen(true);
              }}
              className="gap-1.5"
            >
              <Trash2Icon aria-hidden="true" className="size-3.5" />
              <span>{workspaceCount <= 1 ? "唯一工作区不可删除" : "删除工作区"}</span>
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-foreground">退出当前工作区</div>
              <p className="text-[11px] text-muted-foreground">
                退出后将移出该工作区所有私密群聊并释放访问权限（仅所有者不可直接退出）。
              </p>
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setLeaveConfirmOpen(true)}
            >
              退出工作区
            </Button>
          </div>
        )}
      </div>

      {/* Reject Agent Share Dialog */}
      <AlertDialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>拒绝共享申请</AlertDialogTitle>
            <AlertDialogDescription>
              填写拒绝「{rejectTarget?.name}」共享到全工作区的原因（创建人仍可继续私有使用）：
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-6 py-2">
            <Input
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="可选：请补充系统提示词或名称规范说明"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="ghost" />}>
              取消
            </AlertDialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={Boolean(busyAgentId)}
              onClick={() => void handleRejectAgent()}
            >
              确认拒绝
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      {/* Transfer Ownership Confirm */}
      <AlertDialog open={transferConfirmOpen} onOpenChange={setTransferConfirmOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>确认转让工作区所有权</AlertDialogTitle>
            <AlertDialogDescription>
              转让后新所有者将拥有最高权限（删除工作区、管理管理员等），你的角色将自动变为管理员。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="ghost" />}>
              取消
            </AlertDialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={transferring}
              onClick={() => void handleConfirmTransfer()}
            >
              {transferring ? "转让中..." : "确认转让"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      {/* Delete Workspace Confirm */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>确认永久删除工作区「{workspace.name}」</AlertDialogTitle>
            <AlertDialogDescription>
              请输入工作区名称 <code className="font-mono font-semibold">{workspace.name}</code>{" "}
              以确认彻底删除：
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-6 py-2">
            <Input
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder={workspace.name}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="ghost" />}>
              取消
            </AlertDialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={deletingWs || deleteConfirmText.trim() !== workspace.name}
              onClick={() => void handleConfirmDelete()}
            >
              {deletingWs ? "删除中..." : "永久删除"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>

      {/* Leave Workspace Confirm */}
      <AlertDialog open={leaveConfirmOpen} onOpenChange={setLeaveConfirmOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>确认退出工作区「{workspace.name}」</AlertDialogTitle>
            <AlertDialogDescription>
              退出后需重新受邀才能加入该工作区。确定继续吗？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="ghost" />}>
              取消
            </AlertDialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={leaving}
              onClick={() => void handleConfirmLeave()}
            >
              {leaving ? "退出中..." : "确认退出"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
