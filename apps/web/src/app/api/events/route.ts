import { getActiveAgentRuns, WORKBENCH_EVENTS_CHANNEL } from "@/server/infra/realtime";
import { createRedisSubscriber } from "@/server/infra/redis";
import { getUserAuthSnapshot } from "@/server/domains/auth/authz-cache";
import { isUserRoomMember, resolveAuthSessionContext } from "@/server/domains/auth/session";
import { getRoomRecord, listUserRoomIds } from "@/server/domains/rooms/repo";
import {
  sanitizeRoomTeamTaskForViewer,
  sanitizeRoomThreadForViewer,
} from "@/server/domains/rooms/threads-repo";
import { hasWorkspacePermission, isWorkspaceAdminRole, type WorkspaceRole } from "@kova/protocol";
import type { WorkbenchRealtimeEvent } from "@/types/realtime";

const encoder = new TextEncoder();

function encodeSse(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function canUserSeeCustomAgentEvent(
  agent: { workspaceId: string; createdByUserId?: string; shareStatus: string },
  userId: string,
  rolesByWorkspace: Record<string, WorkspaceRole>
): boolean {
  if (agent.shareStatus === "approved") return true;
  if (agent.createdByUserId && agent.createdByUserId === userId) return true;
  if (
    agent.shareStatus === "pending" &&
    isWorkspaceAdminRole(rolesByWorkspace[agent.workspaceId])
  ) {
    return true;
  }
  return false;
}

function shouldDeliverEventToUser(
  event: WorkbenchRealtimeEvent,
  userId: string,
  authorizedWsIds: ReadonlySet<string>,
  authorizedRoomIds: ReadonlySet<string>,
  rolesByWorkspace: Record<string, WorkspaceRole>
): boolean {
  switch (event.type) {
    case "secretary_reset":
    case "secretary_message_added":
    case "secretary_stream_start":
    case "secretary_stream_delta":
    case "secretary_stream_thinking":
    case "secretary_stream_tool":
    case "secretary_stream_end":
    case "agent_chat_session_created":
    case "agent_chat_session_updated":
    case "agent_chat_session_deleted":
    case "agent_chat_reset":
    case "agent_chat_message_added":
    case "agent_chat_stream_start":
    case "agent_chat_stream_delta":
    case "agent_chat_stream_thinking":
    case "agent_chat_stream_tool":
    case "agent_chat_stream_end":
      if (event.userId && event.userId !== userId) return false;
      return authorizedWsIds.has(event.workspaceId);

    case "agent_created":
      return (
        authorizedWsIds.has(event.agent.workspaceId) &&
        canUserSeeCustomAgentEvent(event.agent, userId, rolesByWorkspace)
      );

    case "agent_updated":
      return authorizedWsIds.has(event.agent.workspaceId);

    case "agent_deleted":
      return authorizedWsIds.has(event.workspaceId);

    case "runtimes_changed":
      if (!authorizedWsIds.has(event.workspaceId)) return false;
      if (event.userId && event.userId !== userId) {
        return Boolean(
          event.isCloudSandbox &&
          hasWorkspacePermission(rolesByWorkspace[event.workspaceId], "sandbox:manage_any")
        );
      }
      return true;

    case "providers_changed":
      if (!authorizedWsIds.has(event.workspaceId)) return false;
      if (event.scope === "user" && event.ownerUserId !== userId) return false;
      return true;

    case "decision_config_changed":
      return (
        authorizedWsIds.has(event.workspaceId) &&
        isWorkspaceAdminRole(rolesByWorkspace[event.workspaceId])
      );

    case "connectors_changed":
    case "tasks_reordered":
    case "file_deleted":
    case "workspace_members_changed":
    case "workspace_deleted":
      return authorizedWsIds.has(event.workspaceId);

    case "workspace_member_removed":
      return event.userId === userId || authorizedWsIds.has(event.workspaceId);

    case "workspace_created":
    case "workspace_updated":
      return authorizedWsIds.has(event.workspace.id);

    case "room_created":
    case "room_updated":
      return authorizedWsIds.has(event.room.workspaceId) && isUserRoomMember(event.room, userId);

    case "room_deleted":
      return authorizedWsIds.has(event.workspaceId) && authorizedRoomIds.has(event.roomId);

    case "room_user_preference_updated":
      return (
        event.userId === userId &&
        authorizedWsIds.has(event.workspaceId) &&
        authorizedRoomIds.has(event.roomId)
      );

    case "room_reset":
    case "room_message_added":
    case "room_message_deleted":
    case "room_stream_start":
    case "room_stream_delta":
    case "room_stream_thinking":
    case "room_stream_tool":
    case "room_stream_end":
    case "room_thread_created":
    case "room_thread_updated":
    case "room_thread_deleted":
    case "room_team_task_created":
    case "room_team_task_updated":
      return authorizedRoomIds.has(event.roomId);

    case "room_thread_message_added":
    case "room_thread_stream_start":
    case "room_thread_stream_delta":
    case "room_thread_stream_thinking":
    case "room_thread_stream_tool":
    case "room_thread_stream_end":
    case "room_team_task_stream_start":
    case "room_team_task_stream_delta":
    case "room_team_task_stream_thinking":
    case "room_team_task_stream_tool":
    case "room_team_task_stream_end":
      if (!event.userId || event.userId !== userId) return false;
      return authorizedRoomIds.has(event.roomId);

    case "task_created":
    case "task_updated":
    case "task_asset_added":
    case "task_asset_deleted":
      if (!authorizedWsIds.has(event.task.workspaceId)) return false;
      if (event.task.roomId && !authorizedRoomIds.has(event.task.roomId)) return false;
      return true;

    case "task_session_created":
      if (!authorizedWsIds.has(event.task.workspaceId)) return false;
      if (event.task.roomId && !authorizedRoomIds.has(event.task.roomId)) return false;
      return true;

    case "task_session_message_added":
    case "task_session_stream_start":
    case "task_session_stream_delta":
    case "task_session_stream_thinking":
    case "task_session_stream_tool":
    case "task_session_stream_end":
    case "task_session_deleted":
      return Boolean(event.userId && event.userId === userId);

    case "file_added":
      if (!authorizedWsIds.has(event.file.workspaceId)) return false;
      if (event.file.storageKey.startsWith("users/") && event.file.userId !== userId) return false;
      if (event.file.roomId && !authorizedRoomIds.has(event.file.roomId)) return false;
      if (event.file.sessionId && event.file.userId !== userId) return false;
      if (
        event.file.messageId &&
        (event.file.messageId.startsWith("sec-") ||
          event.file.messageId.startsWith("acm-") ||
          event.file.messageId.startsWith("rtm-")) &&
        event.file.userId !== userId
      ) {
        return false;
      }
      return true;

    default:
      return true;
  }
}

export async function GET(request: Request): Promise<Response> {
  const ctx = await resolveAuthSessionContext(request);
  if (!ctx) {
    return Response.json({ error: "请先登录" }, { status: 401 });
  }

  const user = ctx.user;
  let rolesByWorkspace: Record<string, WorkspaceRole> = { ...ctx.rolesByWorkspace };
  let authorizedWsIds = new Set(Object.keys(rolesByWorkspace));
  let authorizedRoomIds = new Set(await listUserRoomIds(user.id, Array.from(authorizedWsIds)));

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let pingTimer: ReturnType<typeof setInterval> | undefined;
      const subscriber = createRedisSubscriber();

      const safeEnqueue = (chunk: Uint8Array): void => {
        if (closed) return;
        try {
          controller.enqueue(chunk);
        } catch {
          closed = true;
        }
      };

      const cleanup = (): void => {
        if (closed) return;
        closed = true;
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = undefined;
        }
        void subscriber.unsubscribe(WORKBENCH_EVENTS_CHANNEL).catch(() => {});
        subscriber.disconnect();
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      };

      request.signal.addEventListener("abort", cleanup, { once: true });

      let eventQueue: Promise<void> = Promise.resolve();

      const processRedisEvent = async (message: string): Promise<void> => {
        if (closed) return;
        let parsed: WorkbenchRealtimeEvent;
        try {
          parsed = JSON.parse(message) as WorkbenchRealtimeEvent;
        } catch {
          return;
        }

        // Refresh membership & role sets dynamically if workspace membership or workspace list changed
        if (
          parsed.type === "workspace_members_changed" ||
          parsed.type === "workspace_created" ||
          parsed.type === "workspace_member_removed" ||
          parsed.type === "workspace_deleted"
        ) {
          try {
            const snapshot = await getUserAuthSnapshot(user.id);
            const nextRoles = snapshot?.roles ?? {};
            const wsIds = Object.keys(nextRoles);
            const roomIds = await listUserRoomIds(user.id, wsIds);
            rolesByWorkspace = nextRoles;
            const wasAuthorized =
              parsed.type === "workspace_deleted" && authorizedWsIds.has(parsed.workspaceId);
            const wasRemovedUser =
              parsed.type === "workspace_member_removed" && parsed.userId === user.id;
            authorizedWsIds = new Set(wsIds);
            authorizedRoomIds = new Set(roomIds);

            if (
              !closed &&
              (wasAuthorized ||
                wasRemovedUser ||
                shouldDeliverEventToUser(
                  parsed,
                  user.id,
                  authorizedWsIds,
                  authorizedRoomIds,
                  rolesByWorkspace
                ))
            ) {
              safeEnqueue(encoder.encode(`event: realtime\ndata: ${message}\n\n`));
            }
          } catch {
            // Keep existing authorization sets on transient failure
          }
          return;
        }

        if (parsed.type === "room_created") {
          if (
            !authorizedWsIds.has(parsed.room.workspaceId) &&
            isUserRoomMember(parsed.room, user.id)
          ) {
            try {
              const snapshot = await getUserAuthSnapshot(user.id);
              if (snapshot?.roles) {
                rolesByWorkspace = snapshot.roles;
                authorizedWsIds = new Set(Object.keys(rolesByWorkspace));
              }
            } catch {
              // Ignore snapshot refresh failure
            }
          }
          if (
            authorizedWsIds.has(parsed.room.workspaceId) &&
            isUserRoomMember(parsed.room, user.id)
          ) {
            authorizedRoomIds.add(parsed.room.id);
            safeEnqueue(encoder.encode(`event: realtime\ndata: ${message}\n\n`));
          }
          return;
        }

        if (parsed.type === "room_updated") {
          if (
            !authorizedWsIds.has(parsed.room.workspaceId) &&
            isUserRoomMember(parsed.room, user.id)
          ) {
            try {
              const snapshot = await getUserAuthSnapshot(user.id);
              if (snapshot?.roles) {
                rolesByWorkspace = snapshot.roles;
                authorizedWsIds = new Set(Object.keys(rolesByWorkspace));
              }
            } catch {
              // Ignore snapshot refresh failure
            }
          }
          const isNowMember =
            authorizedWsIds.has(parsed.room.workspaceId) && isUserRoomMember(parsed.room, user.id);
          const wasMember = authorizedRoomIds.has(parsed.room.id);
          if (isNowMember) {
            authorizedRoomIds.add(parsed.room.id);
            safeEnqueue(encoder.encode(`event: realtime\ndata: ${message}\n\n`));
          } else if (wasMember) {
            authorizedRoomIds.delete(parsed.room.id);
            const removedEvent: WorkbenchRealtimeEvent = {
              type: "room_deleted",
              workspaceId: parsed.room.workspaceId,
              roomId: parsed.room.id,
            };
            safeEnqueue(encodeSse("realtime", removedEvent));
          }
          return;
        }

        if (parsed.type === "room_deleted") {
          if (authorizedRoomIds.has(parsed.roomId)) {
            authorizedRoomIds.delete(parsed.roomId);
            safeEnqueue(encoder.encode(`event: realtime\ndata: ${message}\n\n`));
          }
          return;
        }

        if (parsed.type === "room_message_added" && !authorizedRoomIds.has(parsed.roomId)) {
          try {
            const room = await getRoomRecord(parsed.roomId);
            if (room && isUserRoomMember(room, user.id)) {
              if (!authorizedWsIds.has(room.workspaceId)) {
                const snapshot = await getUserAuthSnapshot(user.id);
                if (snapshot?.roles) {
                  rolesByWorkspace = snapshot.roles;
                  authorizedWsIds = new Set(Object.keys(rolesByWorkspace));
                }
              }
              if (authorizedWsIds.has(room.workspaceId)) {
                authorizedRoomIds.add(room.id);
                safeEnqueue(encodeSse("realtime", { type: "room_created", room }));
              }
            }
          } catch {
            // Keep existing authorization sets on transient failure
          }
        }

        if (
          !shouldDeliverEventToUser(
            parsed,
            user.id,
            authorizedWsIds,
            authorizedRoomIds,
            rolesByWorkspace
          )
        ) {
          return;
        }

        if (parsed.type === "agent_updated") {
          if (!canUserSeeCustomAgentEvent(parsed.agent, user.id, rolesByWorkspace)) {
            safeEnqueue(
              encodeSse("realtime", {
                type: "agent_deleted",
                workspaceId: parsed.agent.workspaceId,
                agentId: parsed.agent.id,
              })
            );
            return;
          }
        } else if (parsed.type === "task_session_created") {
          const ownerId = parsed.userId ?? parsed.session.createdByUserId;
          if (!ownerId || ownerId !== user.id) {
            safeEnqueue(encodeSse("realtime", { type: "task_updated", task: parsed.task }));
            return;
          }
        } else if (parsed.type === "room_thread_created" || parsed.type === "room_thread_updated") {
          const sanitized = sanitizeRoomThreadForViewer(parsed.thread, user.id);
          if (sanitized !== parsed.thread) {
            safeEnqueue(encodeSse("realtime", { ...parsed, thread: sanitized }));
            return;
          }
        } else if (
          parsed.type === "room_team_task_created" ||
          parsed.type === "room_team_task_updated"
        ) {
          const sanitized = sanitizeRoomTeamTaskForViewer(parsed.task, parsed.userId, user.id);
          if (sanitized !== parsed.task) {
            safeEnqueue(encodeSse("realtime", { ...parsed, task: sanitized }));
            return;
          }
        }
        safeEnqueue(encoder.encode(`event: realtime\ndata: ${message}\n\n`));
      };

      subscriber.on("message", (channel, message) => {
        if (channel !== WORKBENCH_EVENTS_CHANNEL || closed) return;
        eventQueue = eventQueue.then(() => processRedisEvent(message)).catch(() => {});
      });

      subscriber.on("error", () => {
        // ioredis auto-reconnects; prevent unhandled error event crash
      });

      try {
        await subscriber.subscribe(WORKBENCH_EVENTS_CHANNEL);
        const allActiveRuns = await getActiveAgentRuns();
        const filteredRuns = allActiveRuns.filter((run) => {
          if (run.scopeType === "secretary" || run.scopeType === "agent_chat") {
            const parts = run.scopeKey.split(":");
            const runWsId = parts[1];
            const runUserId = parts[2];
            if (runUserId && runUserId !== user.id) return false;
            return Boolean(runWsId && authorizedWsIds.has(runWsId));
          }
          if (run.scopeType === "room") {
            return authorizedRoomIds.has(run.targetId);
          }
          if (
            run.scopeType === "room_thread" ||
            run.scopeType === "room_team_task" ||
            run.scopeType === "task_session"
          ) {
            return Boolean(run.ownerUserId && run.ownerUserId === user.id);
          }
          return true;
        });

        safeEnqueue(
          encodeSse("connected", {
            ts: new Date().toISOString(),
            activeRuns: filteredRuns,
          })
        );

        pingTimer = setInterval(() => {
          safeEnqueue(encoder.encode(": ping\n\n"));
        }, 20_000);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Redis 实时订阅失败";
        safeEnqueue(encodeSse("error", { message }));
        cleanup();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
