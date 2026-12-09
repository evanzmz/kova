import type { Room, RoomMember } from "@/types/workbench";

export function resolveMentionedRoomAgents(room: Room, mentions: string[]): RoomMember[] {
  const matched = new Map<string, RoomMember>();
  for (const raw of mentions) {
    const target = raw.trim().toLowerCase();
    if (!target) continue;
    const member = room.members.find(
      (candidate) =>
        candidate.kind === "agent" &&
        (candidate.handle.toLowerCase() === target || candidate.name.toLowerCase() === target)
    );
    if (member) matched.set(member.id, member);
  }
  return [...matched.values()];
}

export function getSingleMentionedRuntimeId(room: Room, mentions: string[]): string | undefined {
  const [first, second] = resolveMentionedRoomAgents(room, mentions);
  return !second && first?.agentSource === "runtime" ? first.runtimeId : undefined;
}
