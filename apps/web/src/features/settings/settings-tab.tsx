"use client";

import {
  BellIcon,
  Building2Icon,
  CpuIcon,
  PlugIcon,
  ServerIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  UserRoundIcon,
  UsersIcon,
} from "lucide-react";
import type { ReactElement } from "react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { RuntimesPanel } from "@/features/runtimes/runtimes-panel";
import { cn } from "@/lib/utils";
import {
  hasWorkspacePermission,
  type AuthUser,
  type CreateModelProviderInput,
  type DecisionTestResult,
  type DiscoverProviderModelsInput,
  type DiscoverProviderModelsResult,
  type ModelProviderItem,
  type ProviderTestResult,
  type TestDraftProviderInput,
  type TestWorkspaceDecisionConfigInput,
  type UpdateModelProviderInput,
  type UpdateUserProfileInput,
  type UpdateWorkspaceDecisionConfigInput,
  type WorkspaceDecisionConfigItem,
  type WorkspaceMemberItem,
  type WorkspaceRole,
} from "@kova/protocol";
import type {
  CustomAgentItem,
  PiRuntimeInfo,
  RuntimeMachineItem,
  RuntimeTokenItem,
  SettingsSection,
  Workspace,
} from "@/types/workbench";
import { ConnectorsSection } from "./connectors-section";
import { MembersSection } from "./members-section";
import { ModelProvidersSection } from "./model-providers-section";
import { NotificationsSection } from "./notifications-section";
import { ProfileSection } from "./profile-section";
import { WorkspaceSection } from "./workspace-section";

interface SettingsTabProps {
  workspace: Workspace;
  currentRole: WorkspaceRole;
  currentUser: AuthUser | null;
  members: WorkspaceMemberItem[];
  customAgents: CustomAgentItem[];
  workspaceCount: number;
  memberCount: number;
  activeSection: SettingsSection;
  providers: ModelProviderItem[];
  decisionConfig: WorkspaceDecisionConfigItem | null;
  machines: RuntimeMachineItem[];
  tokens: RuntimeTokenItem[];
  enabledConnectorIds: string[];
  piInfo: PiRuntimeInfo | null;
  onSelectSection: (section: SettingsSection) => void;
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
  onToggleWorkspaceConnector: (
    workspaceId: string,
    connectorId: string,
    enabled: boolean
  ) => Promise<{ ok: boolean; error?: string }> | void;
  onUpdateProfile: (
    input: UpdateUserProfileInput
  ) => Promise<{ ok: boolean; user?: AuthUser; error?: string }>;
}

const UPCOMING_SECTIONS = [
  { id: "general", label: "通用偏好", icon: SlidersHorizontalIcon },
  { id: "skills", label: "技能与模板", icon: SparklesIcon },
] as const;

export function SettingsTab({
  workspace,
  currentRole,
  currentUser,
  members,
  customAgents,
  workspaceCount,
  memberCount,
  activeSection,
  providers,
  decisionConfig,
  machines,
  tokens,
  enabledConnectorIds,
  piInfo,
  onSelectSection,
  onUpdateWorkspace,
  onDeleteWorkspace,
  onTransferOwnership,
  onLeaveWorkspace,
  onReviewAgentShare,
  onUnshareAgent,
  onCreateProvider,
  onUpdateProvider,
  onDeleteProvider,
  onTestProvider,
  onTestDraftProvider,
  onDiscoverProviderModels,
  onUpdateDecisionConfig,
  onTestDecisionConfig,
  onToggleWorkspaceConnector,
  onUpdateProfile,
}: SettingsTabProps): ReactElement {
  const enabledProviderCount = providers.filter((p) => p.enabled).length;
  const onlineMachineCount = machines.filter((m) => m.status === "online").length;
  const cloudSandbox =
    machines.find(
      (m) =>
        m.kind === "cloud-sandbox" &&
        (!currentUser?.id || !m.ownerUserId || m.ownerUserId === currentUser.id)
    ) ?? machines.find((m) => m.kind === "cloud-sandbox");
  const cloudState =
    cloudSandbox?.sandboxState ?? (cloudSandbox?.status === "online" ? "running" : "standby");
  const runtimeStatusText =
    onlineMachineCount > 0
      ? `${onlineMachineCount} 在线`
      : cloudState === "starting"
        ? "启动中"
        : cloudState === "error"
          ? "异常"
          : "待命";

  return (
    <section aria-label="工作区设置" className="flex min-h-0 flex-1 overflow-hidden bg-background">
      {/* Left Sub-Navigation */}
      <aside
        aria-label="设置分类"
        className="flex w-56 shrink-0 flex-col border-r bg-muted/20 p-3 select-none"
      >
        <div className="mb-3 flex items-center gap-2 px-2 pt-1">
          <SettingsIcon aria-hidden="true" className="size-4 text-muted-foreground" />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-foreground">设置</h1>
            <p className="truncate text-[11px] text-muted-foreground">{workspace.name}</p>
          </div>
        </div>

        <nav className="space-y-1">
          <div className="mb-1 px-2.5 text-[10.5px] font-medium text-muted-foreground/80">
            个人账号
          </div>
          <button
            type="button"
            aria-current={activeSection === "profile" ? "page" : undefined}
            onClick={() => onSelectSection("profile")}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
              activeSection === "profile"
                ? "bg-accent font-medium text-accent-foreground"
                : "text-foreground/80 hover:bg-accent/60 hover:text-foreground"
            )}
          >
            {currentUser ? (
              <UserAvatar
                name={currentUser.name}
                avatar={currentUser.avatar}
                avatarText={currentUser.avatarText}
                avatarTone={currentUser.avatarTone}
                decorative
                className="size-4 shrink-0"
                fallbackClassName="text-[9px]"
              />
            ) : (
              <UserRoundIcon
                aria-hidden="true"
                className={cn(
                  "size-3.5 shrink-0",
                  activeSection === "profile" ? "text-foreground" : "text-muted-foreground"
                )}
              />
            )}
            <span className="min-w-0 flex-1 truncate">个人资料</span>
          </button>

          <button
            type="button"
            aria-current={activeSection === "notifications" ? "page" : undefined}
            onClick={() => onSelectSection("notifications")}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
              activeSection === "notifications"
                ? "bg-accent font-medium text-accent-foreground"
                : "text-foreground/80 hover:bg-accent/60 hover:text-foreground"
            )}
          >
            <BellIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0",
                activeSection === "notifications" ? "text-foreground" : "text-muted-foreground"
              )}
            />
            <span className="min-w-0 flex-1 truncate">消息提醒</span>
          </button>

          <div className="pt-2.5 pb-1">
            <div className="px-2.5 text-[10.5px] font-medium text-muted-foreground/80">
              工作区设置
            </div>
          </div>

          <button
            type="button"
            aria-current={activeSection === "workspace" ? "page" : undefined}
            onClick={() => onSelectSection("workspace")}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
              activeSection === "workspace"
                ? "bg-accent font-medium text-accent-foreground"
                : "text-foreground/80 hover:bg-accent/60 hover:text-foreground"
            )}
          >
            <Building2Icon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0",
                activeSection === "workspace" ? "text-foreground" : "text-muted-foreground"
              )}
            />
            <span className="min-w-0 flex-1 truncate">工作区与审批</span>
            {hasWorkspacePermission(currentRole, "agent:review_share") &&
              customAgents.some((a) => a.shareStatus === "pending") && (
                <span className="shrink-0 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 tabular-nums dark:text-amber-300">
                  {customAgents.filter((a) => a.shareStatus === "pending").length}
                </span>
              )}
          </button>

          <button
            type="button"
            aria-current={activeSection === "providers" ? "page" : undefined}
            onClick={() => onSelectSection("providers")}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
              activeSection === "providers"
                ? "bg-accent font-medium text-accent-foreground"
                : "text-foreground/80 hover:bg-accent/60 hover:text-foreground"
            )}
          >
            <CpuIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0",
                activeSection === "providers" ? "text-foreground" : "text-muted-foreground"
              )}
            />
            <span className="min-w-0 flex-1 truncate">模型服务商</span>
            <span
              className={cn(
                "shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
                enabledProviderCount > 0
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
              )}
            >
              {enabledProviderCount}
            </span>
          </button>

          <button
            type="button"
            aria-current={activeSection === "runtimes" ? "page" : undefined}
            onClick={() => onSelectSection("runtimes")}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
              activeSection === "runtimes"
                ? "bg-accent font-medium text-accent-foreground"
                : "text-foreground/80 hover:bg-accent/60 hover:text-foreground"
            )}
          >
            <ServerIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0",
                activeSection === "runtimes" ? "text-foreground" : "text-muted-foreground"
              )}
            />
            <span className="min-w-0 flex-1 truncate">运行时</span>
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
                onlineMachineCount > 0
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : cloudState === "starting"
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : cloudState === "error"
                      ? "bg-destructive/15 text-destructive"
                      : "bg-muted text-muted-foreground"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  onlineMachineCount > 0
                    ? "bg-emerald-500"
                    : cloudState === "starting"
                      ? "animate-pulse bg-amber-500"
                      : cloudState === "error"
                        ? "bg-destructive"
                        : "bg-muted-foreground/50"
                )}
              />
              {runtimeStatusText}
            </span>
          </button>

          <button
            type="button"
            aria-current={activeSection === "connectors" ? "page" : undefined}
            onClick={() => onSelectSection("connectors")}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
              activeSection === "connectors"
                ? "bg-accent font-medium text-accent-foreground"
                : "text-foreground/80 hover:bg-accent/60 hover:text-foreground"
            )}
          >
            <PlugIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0",
                activeSection === "connectors" ? "text-foreground" : "text-muted-foreground"
              )}
            />
            <span className="min-w-0 flex-1 truncate">外部连接器</span>
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
              {enabledConnectorIds.length}
            </span>
          </button>

          <button
            type="button"
            aria-current={activeSection === "members" ? "page" : undefined}
            onClick={() => onSelectSection("members")}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
              activeSection === "members"
                ? "bg-accent font-medium text-accent-foreground"
                : "text-foreground/80 hover:bg-accent/60 hover:text-foreground"
            )}
          >
            <UsersIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0",
                activeSection === "members" ? "text-foreground" : "text-muted-foreground"
              )}
            />
            <span className="min-w-0 flex-1 truncate">成员与邀请</span>
            {memberCount > 0 && (
              <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
                {memberCount}
              </span>
            )}
          </button>

          <div className="pt-3">
            <div className="mb-1 px-2.5 text-[10.5px] font-medium text-muted-foreground/80">
              后续扩展
            </div>
            {UPCOMING_SECTIONS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  aria-disabled="true"
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-muted-foreground/65"
                >
                  <Icon aria-hidden="true" className="size-3.5 shrink-0 opacity-70" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[9.5px] text-muted-foreground">
                    规划中
                  </span>
                </div>
              );
            })}
          </div>
        </nav>
      </aside>

      {/* Right Content Pane */}
      <ScrollArea className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-4xl px-6 py-6">
          {activeSection === "profile" ? (
            <ProfileSection
              key={currentUser?.id ?? "anonymous"}
              currentUser={currentUser}
              onUpdateProfile={onUpdateProfile}
            />
          ) : activeSection === "notifications" ? (
            <NotificationsSection />
          ) : activeSection === "workspace" ? (
            <WorkspaceSection
              key={workspace.id}
              workspace={workspace}
              currentRole={currentRole}
              currentUser={currentUser}
              members={members}
              customAgents={customAgents}
              workspaceCount={workspaceCount}
              onUpdateWorkspace={onUpdateWorkspace}
              onDeleteWorkspace={onDeleteWorkspace}
              onTransferOwnership={onTransferOwnership}
              onLeaveWorkspace={onLeaveWorkspace}
              onReviewAgentShare={onReviewAgentShare}
              onUnshareAgent={onUnshareAgent}
            />
          ) : activeSection === "providers" ? (
            <ModelProvidersSection
              workspaceId={workspace.id}
              currentRole={currentRole}
              providers={providers}
              decisionConfig={decisionConfig}
              onCreateProvider={onCreateProvider}
              onUpdateProvider={onUpdateProvider}
              onDeleteProvider={onDeleteProvider}
              onTestProvider={onTestProvider}
              onTestDraftProvider={onTestDraftProvider}
              onDiscoverProviderModels={onDiscoverProviderModels}
              onUpdateDecisionConfig={onUpdateDecisionConfig}
              onTestDecisionConfig={onTestDecisionConfig}
            />
          ) : activeSection === "runtimes" ? (
            <RuntimesPanel machines={machines} tokens={tokens} piInfo={piInfo} embedded />
          ) : activeSection === "members" ? (
            <MembersSection
              workspaceId={workspace.id}
              workspaceName={workspace.name}
              currentUser={currentUser}
            />
          ) : (
            <ConnectorsSection
              workspaceId={workspace.id}
              enabledConnectorIds={enabledConnectorIds}
              canManage={hasWorkspacePermission(currentRole, "connector:manage")}
              onToggleConnector={onToggleWorkspaceConnector}
            />
          )}
        </div>
      </ScrollArea>
    </section>
  );
}
