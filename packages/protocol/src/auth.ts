export type WorkspaceRole = "owner" | "admin" | "member";

export interface AuthUser {
  id: string;
  handle: string;
  name: string;
  email: string | null;
  avatarText: string;
  avatarTone: "neutral" | "blue" | "violet" | "emerald" | "amber";
  createdAt: string;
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
  avatarTone: "neutral" | "blue" | "violet" | "emerald" | "amber";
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
