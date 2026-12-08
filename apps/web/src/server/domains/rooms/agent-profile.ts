import { getAgentRecord } from "@/server/domains/agents/repo";
import { canUserUseCustomAgent } from "@/server/domains/agents/service";
import { isMachineAccessibleToUser } from "@/server/domains/auth/guard";
import { AuthError } from "@/server/domains/auth/session";
import { getAgentRuntimeWithMachine } from "@/server/domains/runtimes";
import { DEFAULT_PI_AGENT_MEMBER } from "@/server/domains/workspaces/repo";
import type { Room, RoomMember } from "@/types/workbench";

export interface ResolvedRoomAgentProfile {
  member: RoomMember;
  runtimeId: string | null;
  isLocalRuntime: boolean;
  localMachineName?: string;
  customSystemPrompt?: string;
  agentRole?: string;
  initialModelLabel: string;
}

export function resolveMentionedRoomAgents(room: Room, mentions: string[]): RoomMember[] {
  if (mentions.length === 0) return [];
  const matched: RoomMember[] = [];
  const seenIds = new Set<string>();
  for (const raw of mentions) {
    const target = raw.trim().toLowerCase();
    if (!target) continue;
    const found = room.members.find(
      (member) =>
        member.kind === "agent" &&
        (member.handle.toLowerCase() === target || member.name.toLowerCase() === target)
    );
    if (found && !seenIds.has(found.id)) {
      seenIds.add(found.id);
      matched.push(found);
    }
  }
  return matched;
}

export function pickDefaultRoomAgent(room: Room): RoomMember {
  return room.members.find((m) => m.kind === "agent") ?? DEFAULT_PI_AGENT_MEMBER;
}

export async function resolveAgentExecutionProfile(
  agentMember: RoomMember,
  fallbackRuntimeId?: string | null,
  options?: { actorUserId?: string; workspaceId?: string }
): Promise<ResolvedRoomAgentProfile> {
  if (agentMember.agentSource === "custom" && agentMember.agentId) {
    const customAgent = await getAgentRecord(agentMember.agentId);
    if (!customAgent) {
      throw new AuthError("指定的自定义智能体不存在或已被删除", 404);
    }
    if (options?.workspaceId && customAgent.workspaceId !== options.workspaceId) {
      throw new AuthError("目标自定义智能体不属于当前工作区", 403);
    }
    if (options?.actorUserId && !canUserUseCustomAgent(customAgent, options.actorUserId)) {
      throw new AuthError("该自定义智能体尚未获批分享或仅创建人可用", 403);
    }
    return {
      member: {
        ...agentMember,
        name: customAgent.name,
        handle: customAgent.handle,
        role: customAgent.role,
      },
      runtimeId: null,
      isLocalRuntime: false,
      customSystemPrompt: customAgent.systemPrompt,
      agentRole: customAgent.role,
      initialModelLabel: "正在唤醒云端 Harness 沙箱…",
    };
  }

  if (agentMember.agentSource === "runtime" && agentMember.runtimeId) {
    const rt = await getAgentRuntimeWithMachine(agentMember.runtimeId);
    if (rt && rt.machine.kind === "local") {
      const workspaceId = options?.workspaceId || rt.machine.workspaceId;
      if (
        options?.actorUserId &&
        !isMachineAccessibleToUser(rt.machine, workspaceId, options.actorUserId)
      ) {
        throw new AuthError("该本地执行节点已设为私有，仅所有者可使用", 403);
      }
      return {
        member: agentMember,
        runtimeId: rt.runtime.id,
        isLocalRuntime: true,
        localMachineName: rt.machine.name,
        agentRole: agentMember.role,
        initialModelLabel: `${rt.runtime.displayName} @ ${rt.machine.name}`,
      };
    }
  }

  const cleanFallbackRuntimeId = fallbackRuntimeId?.trim() || null;
  if (cleanFallbackRuntimeId && options?.actorUserId) {
    const rt = await getAgentRuntimeWithMachine(cleanFallbackRuntimeId);
    const targetWs = options.workspaceId || rt?.machine.workspaceId || "";
    if (
      !rt ||
      (targetWs && !isMachineAccessibleToUser(rt.machine, targetWs, options.actorUserId))
    ) {
      throw new AuthError("无权使用指定的执行节点运行时", 403);
    }
  }

  return {
    member: agentMember,
    runtimeId: cleanFallbackRuntimeId,
    isLocalRuntime: false,
    agentRole: agentMember.role,
    initialModelLabel: "正在唤醒云端 Harness 沙箱…",
  };
}
