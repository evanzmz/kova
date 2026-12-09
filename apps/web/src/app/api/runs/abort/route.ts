import { NextResponse } from "next/server";
import {
  requireAuthContext,
  requireRoomAccess,
  requireRoomThreadAccess,
  requireTaskSessionAccess,
  requireWorkspaceAccess,
} from "@/server/domains/auth/guard";
import { authErrorResponse } from "@/server/domains/auth/session";
import { abortEntireTeamThread } from "@/server/domains/rooms/team-orchestrator";
import { getRoomThreadRecord } from "@/server/domains/rooms/threads-repo";
import { findActiveRunForScope } from "@/server/domains/runtimes";
import {
  makeAgentChatScopeKey,
  makeSecretaryScopeKey,
  publishAbortSignal,
  publishDaemonEvent,
} from "@/server/infra/realtime";

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const ctx = await requireAuthContext(request);
    const body = (await request.json()) as { scopeKey?: string };
    const scopeKey = body.scopeKey?.trim();
    if (!scopeKey) {
      return NextResponse.json({ error: "缺少 scopeKey" }, { status: 400 });
    }

    let normalizedScopeKey = scopeKey;
    let activeRun: Awaited<ReturnType<typeof findActiveRunForScope>> = null;

    if (scopeKey.startsWith("room:")) {
      const roomId = scopeKey.slice("room:".length).trim();
      if (!roomId) {
        return NextResponse.json({ error: "无效的 room scopeKey" }, { status: 400 });
      }
      await requireRoomAccess(ctx, roomId);
      activeRun = await findActiveRunForScope("room", roomId);
    } else if (scopeKey.startsWith("room-thread:")) {
      const threadId = scopeKey.slice("room-thread:".length).trim();
      if (!threadId) {
        return NextResponse.json({ error: "无效的 room-thread scopeKey" }, { status: 400 });
      }
      const rawThread = await getRoomThreadRecord(threadId);
      if (!rawThread) {
        return NextResponse.json({ error: "二级会话不存在" }, { status: 404 });
      }
      const { thread } = await requireRoomThreadAccess(ctx, rawThread.roomId, threadId);
      if (thread.kind === "team") {
        await abortEntireTeamThread(thread.id);
        return NextResponse.json({ ok: true, cascadedTeam: true });
      }
      activeRun = await findActiveRunForScope("room_thread", thread.id);
    } else if (scopeKey.startsWith("room-team-task:")) {
      return NextResponse.json(
        {
          error:
            "多 Agent 协作不允许直接停止单个子 Agent 任务，请通过队长总控调整分工或停止整个协作",
        },
        { status: 403 }
      );
    } else if (scopeKey.startsWith("task-session:")) {
      const sessionId = scopeKey.slice("task-session:".length).trim();
      if (!sessionId) {
        return NextResponse.json({ error: "无效的 task-session scopeKey" }, { status: 400 });
      }
      await requireTaskSessionAccess(ctx, sessionId);
      activeRun = await findActiveRunForScope("task_session", sessionId);
    } else if (scopeKey.startsWith("secretary:")) {
      const parts = scopeKey.split(":");
      const workspaceId = parts[1]?.trim() ?? "";
      const targetUserId = parts[2]?.trim();
      if (!workspaceId) {
        return NextResponse.json({ error: "无效的 secretary scopeKey" }, { status: 400 });
      }
      if (targetUserId && targetUserId !== ctx.user.id) {
        return NextResponse.json({ error: "无权中止他人的 Kova 秘书执行" }, { status: 403 });
      }
      requireWorkspaceAccess(ctx, workspaceId);
      normalizedScopeKey = makeSecretaryScopeKey(workspaceId, ctx.user.id);
      activeRun = await findActiveRunForScope("secretary", workspaceId, ctx.user.id);
    } else if (scopeKey.startsWith("agent-chat:")) {
      // Supported formats:
      // - "agent-chat:<workspaceId>:<sessionIdOrTargetKey>" (client shorthand)
      // - "agent-chat:<workspaceId>:<userId>:<sessionIdOrTargetKey>" (canonical)
      const rest = scopeKey.slice("agent-chat:".length);
      const firstColon = rest.indexOf(":");
      const workspaceId = firstColon > 0 ? rest.slice(0, firstColon).trim() : "";
      const remainder = firstColon > 0 ? rest.slice(firstColon + 1) : "";
      let scopeId = "";
      if (
        remainder.startsWith("acs-") ||
        remainder.startsWith("custom:") ||
        remainder.startsWith("runtime:")
      ) {
        scopeId = remainder;
      } else {
        const secondColon = remainder.indexOf(":");
        if (secondColon > 0) {
          const targetUserId = remainder.slice(0, secondColon).trim();
          if (targetUserId && targetUserId !== ctx.user.id) {
            return NextResponse.json({ error: "无权中止他人的智能体对话" }, { status: 403 });
          }
          scopeId = remainder.slice(secondColon + 1);
        }
      }
      if (!workspaceId || !scopeId) {
        return NextResponse.json({ error: "无效的 agent-chat scopeKey" }, { status: 400 });
      }
      requireWorkspaceAccess(ctx, workspaceId);
      normalizedScopeKey = makeAgentChatScopeKey(workspaceId, ctx.user.id, scopeId);
      activeRun = await findActiveRunForScope("agent_chat", scopeId, ctx.user.id);
    } else {
      return NextResponse.json({ error: "不支持的 scopeKey 类型" }, { status: 400 });
    }

    await publishAbortSignal(normalizedScopeKey);
    if (normalizedScopeKey !== scopeKey) {
      await publishAbortSignal(scopeKey);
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
