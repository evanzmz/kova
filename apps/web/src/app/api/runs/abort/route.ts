import { NextResponse } from "next/server";
import {
  makeAgentChatScopeKey,
  makeSecretaryScopeKey,
  publishAbortSignal,
  publishDaemonEvent,
} from "@/server/infra/realtime";
import { getRoomRecord } from "@/server/domains/rooms/repo";
import { abortEntireTeamThread } from "@/server/domains/rooms/team-orchestrator";
import { getRoomThreadRecord } from "@/server/domains/rooms/threads-repo";
import { findActiveRunForScope } from "@/server/domains/runtimes";
import {
  authErrorResponse,
  requireAuthUser,
  requireRoomMember,
  requireWorkspaceMember,
} from "@/server/domains/auth/session";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const user = await requireAuthUser();
    const body = (await request.json()) as { scopeKey?: string };
    const scopeKey = body.scopeKey?.trim();
    if (!scopeKey) {
      return NextResponse.json({ error: "缺少 scopeKey" }, { status: 400 });
    }

    if (scopeKey.startsWith("room:")) {
      const roomId = scopeKey.slice("room:".length);
      const room = await getRoomRecord(roomId);
      if (!room) {
        return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
      }
      await requireWorkspaceMember(user.id, room.workspaceId);
      requireRoomMember(room, user.id);
    } else if (scopeKey.startsWith("room-thread:")) {
      const threadId = scopeKey.slice("room-thread:".length);
      const thread = await getRoomThreadRecord(threadId);
      if (!thread) {
        return NextResponse.json({ error: "二级会话不存在" }, { status: 404 });
      }
      const room = await getRoomRecord(thread.roomId);
      if (!room) {
        return NextResponse.json({ error: "群聊不存在" }, { status: 404 });
      }
      await requireWorkspaceMember(user.id, room.workspaceId);
      requireRoomMember(room, user.id);

      if (thread.kind === "team") {
        await abortEntireTeamThread(thread.id);
        return NextResponse.json({ ok: true, cascadedTeam: true });
      }
    } else if (scopeKey.startsWith("room-team-task:")) {
      return NextResponse.json(
        {
          error:
            "多 Agent 协作不允许直接停止单个子 Agent 任务，请通过队长总控调整分工或停止整个协作",
        },
        { status: 403 }
      );
    }

    await publishAbortSignal(scopeKey);

    let normalizedScopeKey = scopeKey;
    const legacySecretaryMatch = /^secretary:([^:]+)$/.exec(scopeKey);
    if (legacySecretaryMatch) {
      normalizedScopeKey = makeSecretaryScopeKey(legacySecretaryMatch[1], user.id);
      if (normalizedScopeKey !== scopeKey) {
        await publishAbortSignal(normalizedScopeKey);
      }
    }

    let activeRun = null;
    if (scopeKey.startsWith("task-session:")) {
      activeRun = await findActiveRunForScope(
        "task_session",
        scopeKey.slice("task-session:".length)
      );
    } else if (scopeKey.startsWith("room:")) {
      activeRun = await findActiveRunForScope("room", scopeKey.slice("room:".length));
    } else if (scopeKey.startsWith("room-thread:")) {
      activeRun = await findActiveRunForScope("room_thread", scopeKey.slice("room-thread:".length));
    } else if (scopeKey.startsWith("secretary:")) {
      const workspaceId = scopeKey.split(":")[1];
      if (workspaceId) {
        activeRun = await findActiveRunForScope("secretary", workspaceId, user.id);
      }
    } else if (scopeKey.startsWith("agent-chat:")) {
      // Supported formats:
      // - "agent-chat:<workspaceId>:<targetKey>" (client shorthand)
      // - "agent-chat:<workspaceId>:<userId>:<targetKey>" (canonical)
      const rest = scopeKey.slice("agent-chat:".length);
      const firstColon = rest.indexOf(":");
      if (firstColon > 0) {
        const workspaceId = rest.slice(0, firstColon);
        const remainder = rest.slice(firstColon + 1);
        const targetKey =
          remainder.startsWith("custom:") || remainder.startsWith("runtime:")
            ? remainder
            : remainder.slice(remainder.indexOf(":") + 1);
        if (workspaceId && targetKey) {
          normalizedScopeKey = makeAgentChatScopeKey(workspaceId, user.id, targetKey);
          if (normalizedScopeKey !== scopeKey) {
            await publishAbortSignal(normalizedScopeKey);
          }
          activeRun = await findActiveRunForScope("agent_chat", targetKey, user.id);
        }
      }
    }

    if (activeRun) {
      await publishDaemonEvent(activeRun.machineId, {
        type: "run_abort",
        runId: activeRun.id,
        scopeKey: normalizedScopeKey,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return authErrorResponse(error, "发送中断信号失败");
  }
}
