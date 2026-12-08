export type TeamPhase =
  "planning" | "executing" | "reviewing" | "waiting_human" | "completed" | "failed" | "cancelled";

export type RoomTeamTaskStatus =
  "pending" | "queued" | "running" | "completed" | "failed" | "blocked" | "cancelled";

export type RoomThreadMessageKind = "chat" | "plan" | "handoff" | "synthesis";

export interface TeamMemberSnapshot {
  memberId: string;
  handle: string;
  name: string;
  role?: string;
  agentSource?: "default" | "custom" | "runtime";
  agentId?: string;
  runtimeId?: string;
  machineName?: string;
  brandHint?: string;
  avatarText: string;
  avatarTone: "neutral" | "blue" | "violet" | "emerald" | "amber";
  isCaptain?: boolean;
}

export const TEAM_CAPTAIN_CONNECTOR_ID = "team-captain" as const;

export const TEAM_LIMITS = {
  MAX_TASKS_PER_TEAM: 8,
  MAX_RETRIES_PER_TASK: 2,
  MAX_CAPTAIN_ROUNDS: 10,
} as const;
