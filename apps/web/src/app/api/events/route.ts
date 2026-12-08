import { getActiveAgentRuns, WORKBENCH_EVENTS_CHANNEL } from "@/server/infra/realtime";
import { createRedisSubscriber } from "@/server/infra/redis";
import {
  getCurrentAuthUser,
  isUserRoomMember,
  listUserWorkspaceIds,
} from "@/server/domains/auth/session";
import { listUserRoomIds } from "@/server/domains/rooms/repo";
import type { WorkbenchRealtimeEvent } from "@/types/realtime";

const encoder = new TextEncoder();

function encodeSse(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function shouldDeliverEventToUser(
  event: WorkbenchRealtimeEvent,
  userId: string,
  authorizedWsIds: ReadonlySet<string>,
  authorizedRoomIds: ReadonlySet<string>
): boolean {
  switch (event.type) {
    case "secretary_reset":
    case "secretary_message_added":
    case "secretary_stream_start":
    case "secretary_stream_delta":
    case "secretary_stream_thinking":
    case "secretary_stream_tool":
    case "secretary_stream_end":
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
      return authorizedWsIds.has(event.agent.workspaceId);

    case "agent_deleted":
      return authorizedWsIds.has(event.workspaceId);

    case "runtimes_changed":
      if (event.userId && event.userId !== userId) return false;
      return authorizedWsIds.has(event.workspaceId);

    case "providers_changed":
    case "decision_config_changed":
    case "tasks_reordered":
    case "file_deleted":
    case "workspace_members_changed":
      return authorizedWsIds.has(event.workspaceId);

    case "workspace_created":
      return authorizedWsIds.has(event.workspace.id);

    case "room_created":
    case "room_updated":
      return authorizedWsIds.has(event.room.workspaceId) && isUserRoomMember(event.room, userId);

    case "room_deleted":
      return authorizedWsIds.has(event.workspaceId) && authorizedRoomIds.has(event.roomId);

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
    case "room_thread_message_added":
    case "room_thread_stream_start":
    case "room_thread_stream_delta":
    case "room_thread_stream_thinking":
    case "room_thread_stream_tool":
    case "room_thread_stream_end":
    case "room_team_task_created":
    case "room_team_task_updated":
    case "room_team_task_stream_start":
    case "room_team_task_stream_delta":
    case "room_team_task_stream_thinking":
    case "room_team_task_stream_tool":
    case "room_team_task_stream_end":
      return authorizedRoomIds.has(event.roomId);

    case "task_created":
    case "task_updated":
    case "task_asset_added":
    case "task_asset_deleted":
      return authorizedWsIds.has(event.task.workspaceId);

    case "task_session_created":
      return authorizedWsIds.has(event.task.workspaceId);

    case "file_added":
      if (!authorizedWsIds.has(event.file.workspaceId)) return false;
      if (event.file.roomId && !authorizedRoomIds.has(event.file.roomId)) return false;
      return true;

    // Task deletion & task-session streaming events are scoped by ID in client store
    default:
      return true;
  }
}

export async function GET(request: Request): Promise<Response> {
  const user = await getCurrentAuthUser();
  if (!user) {
    return Response.json({ error: "请先登录" }, { status: 401 });
  }

  let authorizedWsIds = new Set(await listUserWorkspaceIds(user.id));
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

      subscriber.on("message", (channel, message) => {
        if (channel !== WORKBENCH_EVENTS_CHANNEL || closed) return;
        let parsed: WorkbenchRealtimeEvent;
        try {
          parsed = JSON.parse(message) as WorkbenchRealtimeEvent;
        } catch {
          return;
        }

        // Refresh membership sets dynamically if workspace membership or workspace list changed
        if (parsed.type === "workspace_members_changed" || parsed.type === "workspace_created") {
          void listUserWorkspaceIds(user.id)
            .then(async (wsIds) => {
              const roomIds = await listUserRoomIds(user.id, wsIds);
              authorizedWsIds = new Set(wsIds);
              authorizedRoomIds = new Set(roomIds);
              if (
                !closed &&
                shouldDeliverEventToUser(parsed, user.id, authorizedWsIds, authorizedRoomIds)
              ) {
                safeEnqueue(encoder.encode(`event: realtime\ndata: ${message}\n\n`));
              }
            })
            .catch(() => {});
          return;
        }

        if (parsed.type === "room_created") {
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

        if (!shouldDeliverEventToUser(parsed, user.id, authorizedWsIds, authorizedRoomIds)) {
          return;
        }
        safeEnqueue(encoder.encode(`event: realtime\ndata: ${message}\n\n`));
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
