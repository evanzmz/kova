import path from "node:path";
import { NextResponse } from "next/server";
import { authenticateMachineDaemonRequest } from "@/server/infra/daemon-auth";
import { publishWorkbenchEvent } from "@/server/infra/realtime";
import { getAgentRunById, touchAgentRunEventActivity } from "@/server/domains/runtimes";
import {
  getRoomTeamTaskRecord,
  getRoomThreadRecord,
  updateRoomTeamTaskRecord,
  updateRoomThreadRecord,
} from "@/server/domains/rooms/threads-repo";
import { getAgentChatSessionMeta } from "@/server/domains/agents/repo";
import { addTaskAssetRecord, getTaskSessionOwnerInfo } from "@/server/domains/tasks/repo";
import {
  extractTextDelta,
  extractThinkingDelta,
  extractToolTrace,
  fromDaemonRunEvent,
  type DaemonEventInput,
} from "@/server/agent";
import { registerWorkspaceArtifact } from "@/server/domains/files/service";
import { touchCloudSandboxActivity } from "@/server/domains/sandboxes/service";

export async function POST(
  request: Request,
  context: { params: Promise<{ runId: string }> }
): Promise<NextResponse> {
  const auth = await authenticateMachineDaemonRequest(request);
  if (!auth) {
    return NextResponse.json({ error: "无效或已吊销的运行时凭证" }, { status: 401 });
  }

  const { runId } = await context.params;
  const run = await getAgentRunById(runId);
  if (!run || run.workspaceId !== auth.workspaceId) {
    return NextResponse.json({ error: "执行记录不存在" }, { status: 404 });
  }

  try {
    const body = (await request.json()) as { events?: DaemonEventInput[] };
    const events = Array.isArray(body.events) ? body.events : [];

    // Keep Cloud Harness sandbox TTL alive & update Watchdog inactivity timestamp while streaming
    if (events.length > 0) {
      void touchCloudSandboxActivity(run.machineId);
      void touchAgentRunEventActivity(run.id);
    }

    const agentChatSessionMeta =
      run.scopeType === "agent_chat" ? await getAgentChatSessionMeta(run.scopeId) : null;
    const isAgentChatLegacyScope =
      run.scopeType === "agent_chat" &&
      (run.scopeId.startsWith("custom:") || run.scopeId.startsWith("runtime:"));
    if (run.scopeType === "agent_chat" && !agentChatSessionMeta && !isAgentChatLegacyScope) {
      return NextResponse.json({ ok: true, skippedDeleted: true });
    }
    const agentChatTargetKey = agentChatSessionMeta?.targetKey ?? run.scopeId;
    const agentChatSessionId = agentChatSessionMeta?.id;

    if (run.scopeType === "task_session") {
      const activeTaskSession = await getTaskSessionOwnerInfo(run.scopeId);
      if (!activeTaskSession) {
        return NextResponse.json({ ok: true, skippedDeleted: true });
      }
    }

    for (const rawEvent of events) {
      if (rawEvent.type === "file_asset" && rawEvent.filePath) {
        const artifact = await registerWorkspaceArtifact({
          workspaceId: run.workspaceId,
          userId: run.userId,
          rawFilePath: rawEvent.filePath,
          roomId: run.scopeType === "room" ? run.scopeId : undefined,
          taskId: run.taskId,
          sessionId: run.scopeType === "task_session" ? run.scopeId : undefined,
          runId: run.id,
          sourceTool: rawEvent.sourceTool ?? run.provider,
          isPersonalScope: run.scopeType !== "room",
        }).catch(() => null);

        if (run.taskId) {
          const saved = await addTaskAssetRecord(run.taskId, {
            sessionId: run.scopeId,
            kind: "file",
            title: artifact?.filename || path.basename(rawEvent.filePath) || rawEvent.filePath,
            pathOrUrl: artifact?.downloadUrl || rawEvent.filePath,
            sourceTool: rawEvent.sourceTool ?? run.provider,
          });
          await publishWorkbenchEvent({
            type: "task_asset_added",
            task: saved.task,
            asset: saved.asset,
          });
        }
        continue;
      }

      const normalized = fromDaemonRunEvent(rawEvent, {
        runId: run.id,
        provider: run.provider,
      });
      if (!normalized) continue;

      if (run.scopeType === "task_session") {
        if (normalized.type === "agent_start") {
          await publishWorkbenchEvent({
            type: "task_session_stream_start",
            userId: run.userId,
            sessionId: run.scopeId,
            agentName: normalized.agentName,
            agentHandle: normalized.agentHandle,
            modelLabel: normalized.modelLabel,
          });
          continue;
        }
        const delta = extractTextDelta(normalized);
        if (delta) {
          await publishWorkbenchEvent({
            type: "task_session_stream_delta",
            userId: run.userId,
            sessionId: run.scopeId,
            text: delta,
          });
          continue;
        }
        const thinkingDelta = extractThinkingDelta(normalized);
        if (thinkingDelta) {
          await publishWorkbenchEvent({
            type: "task_session_stream_thinking",
            userId: run.userId,
            sessionId: run.scopeId,
            text: thinkingDelta,
          });
          continue;
        }
        const trace = extractToolTrace(normalized);
        if (trace) {
          await publishWorkbenchEvent({
            type: "task_session_stream_tool",
            userId: run.userId,
            sessionId: run.scopeId,
            trace,
          });
        }
      } else if (run.scopeType === "room_thread") {
        const thread = await getRoomThreadRecord(run.scopeId);
        if (!thread) continue;
        if (normalized.type === "agent_start") {
          await publishWorkbenchEvent({
            type: "room_thread_stream_start",
            roomId: thread.roomId,
            threadId: thread.id,
            userId: thread.createdByUserId,
            agentName: run.agentName || normalized.agentName,
            agentHandle: run.agentHandle || normalized.agentHandle,
            modelLabel: normalized.modelLabel,
          });
          continue;
        }
        const delta = extractTextDelta(normalized);
        if (delta) {
          await publishWorkbenchEvent({
            type: "room_thread_stream_delta",
            roomId: thread.roomId,
            threadId: thread.id,
            userId: thread.createdByUserId,
            text: delta,
          });
          continue;
        }
        const thinkingDelta = extractThinkingDelta(normalized);
        if (thinkingDelta) {
          await publishWorkbenchEvent({
            type: "room_thread_stream_thinking",
            roomId: thread.roomId,
            threadId: thread.id,
            userId: thread.createdByUserId,
            text: thinkingDelta,
          });
          continue;
        }
        const trace = extractToolTrace(normalized);
        if (trace) {
          await publishWorkbenchEvent({
            type: "room_thread_stream_tool",
            roomId: thread.roomId,
            threadId: thread.id,
            userId: thread.createdByUserId,
            trace,
          });
          if (trace.status === "running") {
            const cleanTool = trace.name.replace(/^mcp__kova__/, "");
            const updatedThread = await updateRoomThreadRecord(thread.id, {
              statusSummary:
                thread.kind === "team"
                  ? cleanTool.startsWith("kova_team_")
                    ? "Kova 队长正在调度协作分工…"
                    : `Kova 正在执行 ${cleanTool}…`
                  : `正在执行 ${cleanTool}…`,
            });
            if (updatedThread) {
              await publishWorkbenchEvent({
                type: "room_thread_updated",
                roomId: thread.roomId,
                thread: updatedThread,
              });
            }
          }
        }
      } else if (run.scopeType === "room_team_task") {
        const teamTask = await getRoomTeamTaskRecord(run.scopeId);
        if (!teamTask) continue;
        const parentThread = await getRoomThreadRecord(teamTask.threadId);
        if (!parentThread) continue;
        const threadOwnerId = parentThread.createdByUserId ?? run.userId;
        if (normalized.type === "agent_start") {
          await publishWorkbenchEvent({
            type: "room_team_task_stream_start",
            roomId: teamTask.roomId,
            threadId: teamTask.threadId,
            taskId: teamTask.id,
            userId: threadOwnerId,
            agentName: run.agentName || teamTask.assigneeName,
            agentHandle: run.agentHandle || teamTask.assigneeHandle,
            modelLabel: normalized.modelLabel,
          });
          continue;
        }
        const delta = extractTextDelta(normalized);
        if (delta) {
          await publishWorkbenchEvent({
            type: "room_team_task_stream_delta",
            roomId: teamTask.roomId,
            threadId: teamTask.threadId,
            taskId: teamTask.id,
            userId: threadOwnerId,
            text: delta,
          });
          continue;
        }
        const thinkingDelta = extractThinkingDelta(normalized);
        if (thinkingDelta) {
          await publishWorkbenchEvent({
            type: "room_team_task_stream_thinking",
            roomId: teamTask.roomId,
            threadId: teamTask.threadId,
            taskId: teamTask.id,
            userId: threadOwnerId,
            text: thinkingDelta,
          });
          continue;
        }
        const trace = extractToolTrace(normalized);
        if (trace) {
          await publishWorkbenchEvent({
            type: "room_team_task_stream_tool",
            roomId: teamTask.roomId,
            threadId: teamTask.threadId,
            taskId: teamTask.id,
            userId: threadOwnerId,
            trace,
          });
          if (trace.status === "running") {
            const cleanTool = trace.name.replace(/^mcp__kova__/, "");
            const updatedTask = await updateRoomTeamTaskRecord(teamTask.id, {
              status: "running",
              statusSummary: `正在执行 ${cleanTool}…`,
            });
            if (updatedTask) {
              await publishWorkbenchEvent({
                type: "room_team_task_updated",
                roomId: teamTask.roomId,
                threadId: teamTask.threadId,
                userId: threadOwnerId,
                task: updatedTask,
              });
            }
          }
        }
      } else if (run.scopeType === "room") {
        if (normalized.type === "agent_start") {
          await publishWorkbenchEvent({
            type: "room_stream_start",
            roomId: run.scopeId,
            agentName: run.agentName || normalized.agentName,
            agentHandle: run.agentHandle || normalized.agentHandle,
            modelLabel: normalized.modelLabel,
          });
          continue;
        }
        const delta = extractTextDelta(normalized);
        if (delta) {
          await publishWorkbenchEvent({
            type: "room_stream_delta",
            roomId: run.scopeId,
            text: delta,
          });
          continue;
        }
        const thinkingDelta = extractThinkingDelta(normalized);
        if (thinkingDelta) {
          await publishWorkbenchEvent({
            type: "room_stream_thinking",
            roomId: run.scopeId,
            text: thinkingDelta,
          });
          continue;
        }
        const trace = extractToolTrace(normalized);
        if (trace) {
          await publishWorkbenchEvent({
            type: "room_stream_tool",
            roomId: run.scopeId,
            trace,
          });
        }
      } else if (run.scopeType === "secretary") {
        if (normalized.type === "agent_start") {
          await publishWorkbenchEvent({
            type: "secretary_stream_start",
            workspaceId: run.scopeId,
            userId: run.userId,
            agentName: "kova",
            agentHandle: "kova",
            modelLabel: normalized.modelLabel,
          });
          continue;
        }
        const delta = extractTextDelta(normalized);
        if (delta) {
          await publishWorkbenchEvent({
            type: "secretary_stream_delta",
            workspaceId: run.scopeId,
            userId: run.userId,
            text: delta,
          });
          continue;
        }
        const thinkingDelta = extractThinkingDelta(normalized);
        if (thinkingDelta) {
          await publishWorkbenchEvent({
            type: "secretary_stream_thinking",
            workspaceId: run.scopeId,
            userId: run.userId,
            text: thinkingDelta,
          });
          continue;
        }
        const trace = extractToolTrace(normalized);
        if (trace) {
          await publishWorkbenchEvent({
            type: "secretary_stream_tool",
            workspaceId: run.scopeId,
            userId: run.userId,
            trace,
          });
        }
      } else if (run.scopeType === "agent_chat") {
        if (normalized.type === "agent_start") {
          await publishWorkbenchEvent({
            type: "agent_chat_stream_start",
            workspaceId: run.workspaceId,
            userId: run.userId,
            targetKey: agentChatTargetKey,
            sessionId: agentChatSessionId,
            agentName: normalized.agentName,
            agentHandle: normalized.agentHandle,
            modelLabel: normalized.modelLabel,
          });
          continue;
        }
        const delta = extractTextDelta(normalized);
        if (delta) {
          await publishWorkbenchEvent({
            type: "agent_chat_stream_delta",
            workspaceId: run.workspaceId,
            userId: run.userId,
            targetKey: agentChatTargetKey,
            sessionId: agentChatSessionId,
            text: delta,
          });
          continue;
        }
        const thinkingDelta = extractThinkingDelta(normalized);
        if (thinkingDelta) {
          await publishWorkbenchEvent({
            type: "agent_chat_stream_thinking",
            workspaceId: run.workspaceId,
            userId: run.userId,
            targetKey: agentChatTargetKey,
            sessionId: agentChatSessionId,
            text: thinkingDelta,
          });
          continue;
        }
        const trace = extractToolTrace(normalized);
        if (trace) {
          await publishWorkbenchEvent({
            type: "agent_chat_stream_tool",
            workspaceId: run.workspaceId,
            userId: run.userId,
            targetKey: agentChatTargetKey,
            sessionId: agentChatSessionId,
            trace,
          });
        }
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "上报流式事件失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
