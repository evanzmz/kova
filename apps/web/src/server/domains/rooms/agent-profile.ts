import { getAgentRecord } from "@/server/domains/agents/repo";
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
  fallbackRuntimeId?: string | null
): Promise<ResolvedRoomAgentProfile> {
  if (agentMember.agentSource === "custom" && agentMember.agentId) {
    const customAgent = await getAgentRecord(agentMember.agentId);
    if (customAgent) {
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
  }

  if (agentMember.agentSource === "runtime" && agentMember.runtimeId) {
    const rt = await getAgentRuntimeWithMachine(agentMember.runtimeId);
    if (rt && rt.machine.kind === "local") {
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

  return {
    member: agentMember,
    runtimeId: fallbackRuntimeId ?? null,
    isLocalRuntime: false,
    agentRole: agentMember.role,
    initialModelLabel: "正在唤醒云端 Harness 沙箱…",
  };
}
