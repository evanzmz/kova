export type WorkspaceRole = "owner" | "admin" | "member";

export type AgentShareStatus = "private" | "pending" | "approved" | "rejected";

export type RuntimeVisibility = "private" | "shared";

export type UserAvatarTone = "neutral" | "blue" | "violet" | "emerald" | "amber";

export interface AuthUser {
  id: string;
  handle: string;
  name: string;
  email: string | null;
  avatarText: string;
  avatarTone: UserAvatarTone;
  avatar?: string | null;
  createdAt: string;
}

export interface UpdateUserProfileInput {
  name?: string;
  avatar?: string | null;
  avatarTone?: UserAvatarTone;
}

export interface WorkspaceMemberItem {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  handle: string;
  name: string;
  email?: string;
  avatarText: string;
  avatarTone: UserAvatarTone;
  avatar?: string | null;
  joinedAt: string;
}

export interface WorkspaceInviteItem {
  id: string;
  workspaceId: string;
  code: string;
  role: Exclude<WorkspaceRole, "owner">;
  maxUses?: number;
  useCount: number;
  expiresAt?: string;
  revokedAt?: string;
  createdByUserId: string;
  createdByName: string;
  invitePath: string;
  createdAt: string;
}

export interface InvitePreviewInfo {
  code: string;
  workspaceId: string;
  workspaceName: string;
  role: Exclude<WorkspaceRole, "owner">;
  inviterName: string;
  valid: boolean;
  reason?: string;
}
