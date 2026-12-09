import {
  getDefaultConnectorIdsForSurface,
  type ExecutionSurface,
  type MessageAttachment,
} from "@kova/protocol";

function formatAttachmentBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatWorkingDirectoryContract(options: {
  workingDirectory?: string;
  isLocalRuntime?: boolean;
  roomId?: string;
}): string | null {
  const dir = options.workingDirectory?.trim();
  const lines: string[] = [];
  if (dir) {
    lines.push(
      options.isLocalRuntime
        ? `当前本地工作目录：${dir}（默认仅围绕当前工作目录读写与执行；如需同步共享成果给团队，请调用 workspace-files 工具写入 room / workspace / artifacts）。`
        : `当前云端工作目录：${dir}（默认产生的文件、代码改动与资料请整理并保存在此工作目录或 artifacts 目录下）。`
    );
  }
  if (options.roomId && options.isLocalRuntime) {
    lines.push(
      `本群云端共享目录路径为 /kova/workspace/rooms/${options.roomId}，可通过 kova_list_volume_files / kova_read_volume_file / kova_write_volume_file (scope="room") 读写群共享文件。`
    );
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

/**
 * Formats user-uploaded attachments into a crisp P1 block with exact sandbox paths & MCP args,
 * enabling both Cloud Harness Sandboxes (`read` / `/kova/workspace/uploads/...`) and local CLIs
 * (`kova_read_volume_file`) to inspect attachments immediately.
 */
export function formatAttachmentsContextBlock(attachments?: MessageAttachment[]): string | null {
  if (!attachments || attachments.length === 0) return null;
  const lines: string[] = [`[用户随本条消息上传的附件 · 共 ${attachments.length} 个]`];
  for (const att of attachments) {
    const uploadsPrefix = "/kova/workspace/uploads/";
    const roomUploadsMatch = att.sandboxPath.match(
      /^\/kova\/workspace\/rooms\/[^/]+\/(uploads\/.+)$/
    );
    let readHint = `kova_read_volume_file(scope="uploads", path="${att.filename}")`;
    if (roomUploadsMatch?.[1]) {
      readHint = `kova_read_volume_file(scope="room", path="${roomUploadsMatch[1]}")`;
    } else if (att.sandboxPath.startsWith(uploadsPrefix)) {
      readHint = `kova_read_volume_file(scope="uploads", path="${att.sandboxPath.slice(uploadsPrefix.length)}")`;
    }
    lines.push(
      `- ${att.filename} (${att.mimeType}, ${formatAttachmentBytes(att.size)})`,
      `  沙箱路径: ${att.sandboxPath}`,
      `  MCP 读取参数: ${readHint}`
    );
  }
  lines.push(
    '提示：云端沙箱可直接通过 read 工具读取上述沙箱路径（图片与文档均可直接查看）；若需生成交付产物供用户在界面预览下载，请写入当前目录的 artifacts/ 或调用 kova_write_volume_file(scope="artifacts" 或 "room", ...)。'
  );
  return lines.join("\n");
}

/**
 * Generates concise Pull-on-demand MCP tool guidance for the P0 system contract,
 * matched against the connectors enabled for the current session.
 */
export function buildMcpToolGuidance(
  surface: ExecutionSurface,
  enabledConnectorIds?: string[] | null
): string {
  const effective =
    enabledConnectorIds === undefined || enabledConnectorIds === null
      ? getDefaultConnectorIdsForSurface(surface)
      : enabledConnectorIds;

  const hasWorkspaceOps = effective.includes("workspace-ops");
  const hasWorkspaceFiles = effective.includes("workspace-files");
  const hasTeamCaptain = effective.includes("team-captain");

  if (!hasWorkspaceOps && !hasWorkspaceFiles && !hasTeamCaptain) {
    return "当前会话未开启 Kova 工作区连接器，请仅基于已有对话上下文与本地环境工具协作。";
  }

  const lines: string[] = [
    "可用的 Kova 内置工具（遵循 Push 极简索引 / Pull 按需拉取原则，先查真实数据再行动，绝不编造工作区状态；调用时请严格使用当前环境工具声明中的准确名称，例如直接调用 `kova_list_tasks`、`kova_list_rooms`，切勿自行拼接 `mcp__kova__` 等未声明前缀）：",
  ];

  if (hasTeamCaptain) {
    lines.push(
      "- Agent Team 队长调度（team-captain）：`kova_team_plan_and_dispatch`（提交任务拆解 DAG 并立即并行派发首波子任务）、`kova_team_add_tasks`（中途追加子任务）、`kova_team_retry_task`（打回返工或改派失败任务）、`kova_team_cancel_task`（取消子任务）、`kova_team_get_board`（拉取全量任务板状态与完整交付内容）"
    );
  }
  if (hasWorkspaceOps) {
    lines.push(
      "- 工作区协作（workspace-ops）：`kova_get_workspace_overview`、`kova_list_rooms`、`kova_get_room_messages`、`kova_post_room_message`、`kova_list_tasks`、`kova_get_task`、`kova_create_task`、`kova_update_task`、`kova_add_task_comment`"
    );
  }
  if (hasWorkspaceFiles) {
    lines.push(
      "- 租户隔离文件（workspace-files）：`kova_list_volume_files`、`kova_read_volume_file`、`kova_write_volume_file`（支持 personal / workspace / room / uploads / artifacts）"
    );
  }

  return lines.join("\n");
}
