import { NextResponse } from "next/server";
import { getLocalCliDisplayName } from "@kova/protocol";
import { makeLocalRuntimeSessionKey } from "@/server/agent/local-bridge";
import { updateHarnessSessionMeta } from "@/server/agent/sessions-repo";
import {
  appendAgentChatMessage,
  getAgentChatSessionMeta,
  getAgentRecord,
} from "@/server/domains/agents/repo";
import { parseAgentChatTargetKey } from "@/server/domains/agents/service";
import {
  bindFilesToContext,
  listWorkspaceFilesByRunId,
  toMessageAttachment,
} from "@/server/domains/files/service";
import { appendRoomMessage, getRoomMessageRecord } from "@/server/domains/rooms/repo";
import { dispatchQueuedRoomFollowUp } from "@/server/domains/rooms/service";
import {
  appendRoomThreadMessage,
  getRoomTeamTaskRecord,
  getRoomThreadRecord,
  updateRoomTeamTaskRecord,
  updateRoomThreadRecord,
} from "@/server/domains/rooms/threads-repo";
import { onTeamCaptainSettled, onTeamTaskSettled } from "@/server/domains/rooms/team-orchestrator";
import {
  finishAgentRun,
  getAgentRunById,
  getAgentRuntimeWithMachine,
} from "@/server/domains/runtimes";
import { touchCloudSandboxActivity } from "@/server/domains/sandboxes/service";
import { appendSecretaryMessage } from "@/server/domains/secretary/repo";
import { appendTaskSessionMessage, getTaskSessionOwnerInfo } from "@/server/domains/tasks/repo";
import { getDefaultMembers } from "@/server/domains/workbench/service";
import { authenticateMachineDaemonRequest } from "@/server/infra/daemon-auth";
import {
  makeAgentChatScopeKey,
  makeRoomScopeKey,
  makeRoomTeamTaskScopeKey,
  makeRoomThreadScopeKey,
  makeSecretaryScopeKey,
  makeTaskSessionScopeKey,
  publishWorkbenchEvent,
  releaseAgentRunLock,
} from "@/server/infra/realtime";
import type { ToolCallTrace } from "@/types/workbench";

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
    const body = (await request.json()) as {
      status?: "completed" | "failed" | "cancelled";
      content?: string;
      thinking?: string;
      toolCalls?: ToolCallTrace[];
      modelLabel?: string;
      agentName?: string;
      externalSessionId?: string;
      error?: string;
    };

    const finalStatus = body.status ?? "completed";
    await finishAgentRun(runId, {
      status: finalStatus,
      externalSessionId: body.externalSessionId,
      error: body.error,
    });

    void touchCloudSandboxActivity(run.machineId);

    const scopeKey =
      run.scopeType === "task_session"
        ? makeTaskSessionScopeKey(run.scopeId)
        : run.scopeType === "room_thread"
          ? makeRoomThreadScopeKey(run.scopeId)
          : run.scopeType === "room_team_task"
            ? makeRoomTeamTaskScopeKey(run.scopeId)
            : run.scopeType === "secretary"
              ? makeSecretaryScopeKey(run.scopeId, run.userId)
              : run.scopeType === "agent_chat"
                ? makeAgentChatScopeKey(run.workspaceId, run.userId || "user-me", run.scopeId)
                : makeRoomScopeKey(run.scopeId);

    const runtimeWithMachine = await getAgentRuntimeWithMachine(run.runtimeId);
    const harnessSessionKey =
      runtimeWithMachine?.machine.kind === "local"
        ? makeLocalRuntimeSessionKey(scopeKey, run.runtimeId)
        : scopeKey;

    await updateHarnessSessionMeta(harnessSessionKey, {
      externalSessionId: body.externalSessionId,
      workingDirectory: run.cwd,
      lastModelLabel: body.modelLabel,
      scopeType: run.scopeType,
      workspaceId: run.workspaceId,
    });

    const text = body.content?.trim();
    const thinking = body.thinking?.trim() || undefined;
    const toolCalls = Array.isArray(body.toolCalls) ? body.toolCalls : [];
    const providerLabel =
      body.agentName ??
      (runtimeWithMachine?.machine.kind === "local"
        ? getLocalCliDisplayName(run.provider)
        : "云端 Harness");

    const runArtifacts = await listWorkspaceFilesByRunId(run.workspaceId, run.id);
    const artifactAttachments = runArtifacts.map(toMessageAttachment);

    if (run.scopeType === "task_session") {
      const activeTaskSession = await getTaskSessionOwnerInfo(run.scopeId);
      if (!activeTaskSession) {
        await releaseAgentRunLock(scopeKey);
        return NextResponse.json({ ok: true, skippedDeleted: true });
      }
      if (text || toolCalls.length > 0 || artifactAttachments.length > 0) {
        const isCustomTaskAgent = Boolean(run.agentId && run.agentId !== "member-agent-kova");
        const agentMessage = await appendTaskSessionMessage(run.scopeId, {
          senderId: isCustomTaskAgent && run.agentId ? run.agentId : `runtime-${run.runtimeId}`,
          senderName: isCustomTaskAgent && run.agentName ? run.agentName : providerLabel,
          senderHandle: isCustomTaskAgent && run.agentHandle ? run.agentHandle : run.provider,
          senderKind: "agent",
          content: text || "已完成执行。",
          thinking,
          attachments: artifactAttachments.length > 0 ? artifactAttachments : undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
          modelLabel: body.modelLabel ?? run.provider,
        });

        if (runArtifacts.length > 0) {
          await bindFilesToContext(
            run.workspaceId,
            runArtifacts.map((f) => f.id),
            { messageId: agentMessage.id }
          );
        }

        await publishWorkbenchEvent({
          type: "task_session_message_added",
          userId: run.userId,
          sessionId: run.scopeId,
          message: agentMessage,
        });
      }

      await releaseAgentRunLock(scopeKey);
      await publishWorkbenchEvent({
        type: "task_session_stream_end",
        userId: run.userId,
        sessionId: run.scopeId,
        error: finalStatus === "failed" ? body.error || "执行失败" : undefined,
      });
    } else if (run.scopeType === "secretary") {
      if (text || toolCalls.length > 0 || artifactAttachments.length > 0) {
        const saved = await appendSecretaryMessage(run.scopeId, {
          userId: run.userId,
          senderId: "member-agent-kova",
          senderName: "kova",
          senderHandle: "kova",
          senderKind: "agent",
          content: text || "已完成执行。",
          thinking,
          attachments: artifactAttachments.length > 0 ? artifactAttachments : undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
          modelLabel: body.modelLabel ?? "云端 Harness",
        });

        if (runArtifacts.length > 0) {
          await bindFilesToContext(
            run.workspaceId,
            runArtifacts.map((f) => f.id),
            { messageId: saved.id }
          );
        }

        await publishWorkbenchEvent({
          type: "secretary_message_added",
          workspaceId: run.scopeId,
          userId: run.userId,
          message: saved,
        });
      }

      await releaseAgentRunLock(scopeKey);
      await publishWorkbenchEvent({
        type: "secretary_stream_end",
        workspaceId: run.scopeId,
        userId: run.userId,
        error: finalStatus === "failed" ? body.error || "执行失败" : undefined,
      });
    } else if (run.scopeType === "agent_chat") {
      const sessionMeta = await getAgentChatSessionMeta(run.scopeId);
      const isLegacyAgentChatScope =
        run.scopeId.startsWith("custom:") || run.scopeId.startsWith("runtime:");
      if (!sessionMeta && !isLegacyAgentChatScope) {
        await releaseAgentRunLock(scopeKey);
        return NextResponse.json({ ok: true, skippedDeleted: true });
      }
      const targetKey = sessionMeta?.targetKey ?? run.scopeId;
      const sessionId = sessionMeta?.id;
      if (text || toolCalls.length > 0 || artifactAttachments.length > 0) {
        const parsedTarget = parseAgentChatTargetKey(targetKey);
        let senderId = `runtime-${run.runtimeId}`;
        let senderName = providerLabel;
        let senderHandle: string = run.provider;

        if (parsedTarget?.targetKind === "custom") {
          const customAgent = await getAgentRecord(parsedTarget.targetId);
          if (customAgent) {
            senderId = customAgent.id;
            senderName = customAgent.name;
            senderHandle = customAgent.handle;
          }
        }

        const saved = await appendAgentChatMessage({
          sessionId,
          workspaceId: run.workspaceId,
          userId: run.userId,
          targetKey,
          senderId,
          senderName,
          senderHandle,
          senderKind: "agent",
          content: text || "已完成执行。",
          thinking,
          attachments: artifactAttachments.length > 0 ? artifactAttachments : undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
          modelLabel:
            body.modelLabel ??
            (parsedTarget?.targetKind === "runtime" ? run.provider : "云端 Harness"),
        });

        if (runArtifacts.length > 0) {
          await bindFilesToContext(
            run.workspaceId,
            runArtifacts.map((f) => f.id),
            { messageId: saved.id }
          );
        }

        await publishWorkbenchEvent({
          type: "agent_chat_message_added",
          workspaceId: run.workspaceId,
          userId: run.userId,
          targetKey,
          sessionId: saved.sessionId ?? sessionId,
          message: saved,
        });
      }

      await releaseAgentRunLock(scopeKey);
      await publishWorkbenchEvent({
        type: "agent_chat_stream_end",
        workspaceId: run.workspaceId,
        userId: run.userId,
        targetKey,
        sessionId,
        error: finalStatus === "failed" ? body.error || "执行失败" : undefined,
      });
    } else if (run.scopeType === "room_team_task") {
      const teamTask = await getRoomTeamTaskRecord(run.scopeId);
      const parentThread = teamTask ? await getRoomThreadRecord(teamTask.threadId) : null;
      if (teamTask && parentThread) {
        const threadOwnerId = parentThread.createdByUserId ?? run.userId;
        if (text || toolCalls.length > 0 || artifactAttachments.length > 0) {
          const workerMsg = await appendRoomThreadMessage(teamTask.threadId, {
            teamTaskId: teamTask.id,
            messageKind: "chat",
            senderId: run.agentId || teamTask.assigneeMemberId,
            senderName: run.agentName || teamTask.assigneeName,
            senderHandle: run.agentHandle || teamTask.assigneeHandle,
            senderKind: "agent",
            content: text || "已完成执行。",
            thinking,
            attachments: artifactAttachments.length > 0 ? artifactAttachments : undefined,
            toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
            modelLabel: body.modelLabel ?? (run.provider !== "pi" ? run.provider : "云端 Harness"),
          });

          if (runArtifacts.length > 0) {
            await bindFilesToContext(
              run.workspaceId,
              runArtifacts.map((f) => f.id),
              { messageId: workerMsg.id }
            );
          }

          await publishWorkbenchEvent({
            type: "room_thread_message_added",
            roomId: teamTask.roomId,
            threadId: teamTask.threadId,
            userId: threadOwnerId,
            message: workerMsg,
          });
        }

        const artifactPaths = runArtifacts.map((a) => a.sandboxPath);

        if (finalStatus !== "completed") {
          const failedOrCancelled = await updateRoomTeamTaskRecord(teamTask.id, {
            status: finalStatus,
            statusSummary: finalStatus === "cancelled" ? "已停止执行" : body.error || "执行失败",
            error: finalStatus === "failed" ? body.error || "执行失败" : null,
            finishedAt: new Date(),
          });
          if (failedOrCancelled) {
            await publishWorkbenchEvent({
              type: "room_team_task_updated",
              roomId: teamTask.roomId,
              threadId: teamTask.threadId,
              userId: threadOwnerId,
              task: failedOrCancelled,
            });
          }
        }

        await releaseAgentRunLock(scopeKey);
        await publishWorkbenchEvent({
          type: "room_team_task_stream_end",
          roomId: teamTask.roomId,
          threadId: teamTask.threadId,
          taskId: teamTask.id,
          userId: threadOwnerId,
          error: finalStatus === "failed" ? body.error || "执行失败" : undefined,
        });

        await onTeamTaskSettled(
          teamTask.id,
          finalStatus,
          finalStatus === "completed" ? text || "已完成执行。" : body.error || "执行失败",
          artifactPaths
        ).catch((err) => {
          console.warn(
            "[kova-team] onTeamTaskSettled failed:",
            err instanceof Error ? err.message : String(err)
          );
        });
      } else {
        await releaseAgentRunLock(scopeKey);
      }
    } else if (run.scopeType === "room_thread") {
      const thread = await getRoomThreadRecord(run.scopeId);
      if (thread) {
        if (text || toolCalls.length > 0 || artifactAttachments.length > 0) {
          const threadMessage = await appendRoomThreadMessage(thread.id, {
            teamTaskId: undefined,
            messageKind: thread.kind === "team" ? "chat" : "chat",
            senderId: run.agentId || thread.agentMemberId,
            senderName: run.agentName || thread.agentName,
            senderHandle: run.agentHandle || thread.agentHandle,
            senderKind: "agent",
            content: text || "已完成执行。",
            thinking,
            attachments: artifactAttachments.length > 0 ? artifactAttachments : undefined,
            toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
            modelLabel: body.modelLabel ?? (run.provider !== "pi" ? run.provider : "云端 Harness"),
          });

          if (runArtifacts.length > 0) {
            await bindFilesToContext(
              run.workspaceId,
              runArtifacts.map((f) => f.id),
              { messageId: threadMessage.id }
            );
          }

          await publishWorkbenchEvent({
            type: "room_thread_message_added",
            roomId: thread.roomId,
            threadId: thread.id,
            userId: thread.createdByUserId,
            message: threadMessage,
          });
        }

        await releaseAgentRunLock(scopeKey);
        await publishWorkbenchEvent({
          type: "room_thread_stream_end",
          roomId: thread.roomId,
          threadId: thread.id,
          userId: thread.createdByUserId,
          error: finalStatus === "failed" ? body.error || "执行失败" : undefined,
        });

        if (thread.kind === "team") {
          await onTeamCaptainSettled(thread.id, finalStatus, body.error).catch((err) => {
            console.warn(
              "[kova-team] onTeamCaptainSettled failed:",
              err instanceof Error ? err.message : String(err)
            );
          });
        } else {
          const executedTools = toolCalls.filter(
            (t) => t.kind !== "thinking" && t.kind !== "note"
          ).length;
          const summaryLine =
            finalStatus === "failed"
              ? body.error || "执行失败"
              : finalStatus === "cancelled"
                ? "已停止执行"
                : executedTools > 0
                  ? `已完成处理 · 执行了 ${executedTools} 个工具`
                  : "已完成处理";

          const updatedThread = await updateRoomThreadRecord(thread.id, {
            status: finalStatus,
            statusSummary: summaryLine,
            error: finalStatus === "failed" ? body.error || "执行失败" : null,
            finishedAt: new Date(),
          });
          if (updatedThread) {
            await publishWorkbenchEvent({
              type: "room_thread_updated",
              roomId: thread.roomId,
              thread: updatedThread,
            });
          }
        }
      } else {
        await releaseAgentRunLock(scopeKey);
      }
    } else {
      if (text || toolCalls.length > 0 || artifactAttachments.length > 0) {
        const [, defaultAgent] = getDefaultMembers();
        let replyTo: { id: string; senderName: string; content: string } | undefined;
        if (run.triggerMessageId) {
          const trigger = await getRoomMessageRecord(run.scopeId, run.triggerMessageId);
          if (trigger) {
            const snippet = trigger.content.replace(/\s+/g, " ").trim();
            replyTo = {
              id: trigger.id,
              senderName: trigger.senderName,
              content:
                snippet.length > 120 ? `${snippet.slice(0, 120)}…` : snippet || "（附件消息）",
            };
          }
        }
        const agentMessage = await appendRoomMessage(run.scopeId, {
          senderId: run.agentId || defaultAgent.id,
          senderName: run.agentName || defaultAgent.name,
          senderHandle: run.agentHandle || defaultAgent.handle,
          senderKind: "agent",
          content: text || "已完成执行。",
          thinking,
          attachments: artifactAttachments.length > 0 ? artifactAttachments : undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
          replyTo,
          modelLabel: body.modelLabel ?? (run.provider !== "pi" ? run.provider : "云端 Harness"),
        });

        if (runArtifacts.length > 0) {
          await bindFilesToContext(
            run.workspaceId,
            runArtifacts.map((f) => f.id),
            { messageId: agentMessage.id }
          );
        }

        await publishWorkbenchEvent({
          type: "room_message_added",
          roomId: run.scopeId,
          message: agentMessage,
        });
      }

      await releaseAgentRunLock(scopeKey);
      await publishWorkbenchEvent({
        type: "room_stream_end",
        roomId: run.scopeId,
        error: finalStatus === "failed" ? body.error || "执行失败" : undefined,
      });

      if (finalStatus !== "cancelled") {
        void dispatchQueuedRoomFollowUp(run.scopeId).catch((err) => {
          console.warn(
            "[kova-room-queue] Failed to dispatch queued follow-up:",
            err instanceof Error ? err.message : String(err)
          );
        });
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "完成执行上报失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
