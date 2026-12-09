export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface ThinkingEffortOption {
  value: ThinkingLevel;
  label: string;
  englishLabel: string;
  description: string;
}

export const ALL_THINKING_LEVEL_OPTIONS: readonly ThinkingEffortOption[] = [
  {
    value: "off",
    label: "关闭",
    englishLabel: "Off",
    description: "不启用深度思考，最快直出",
  },
  {
    value: "minimal",
    label: "极简",
    englishLabel: "Minimal",
    description: "极少思考步数，低延迟轻量推理",
  },
  {
    value: "low",
    label: "轻量",
    englishLabel: "Low",
    description: "简短推理，适合常规问答",
  },
  {
    value: "medium",
    label: "均衡",
    englishLabel: "Medium",
    description: "速度与推理深度平衡",
  },
  {
    value: "high",
    label: "深度",
    englishLabel: "High",
    description: "多步推导，适合复杂设计与排障",
  },
  {
    value: "xhigh",
    label: "极限",
    englishLabel: "Extra High",
    description: "高强度推理预算",
  },
  {
    value: "max",
    label: "最大",
    englishLabel: "Max",
    description: "最高档位推理深度（需模型支持）",
  },
] as const;

export const THINKING_EFFORT_OPTIONS: readonly ThinkingEffortOption[] =
  ALL_THINKING_LEVEL_OPTIONS.filter((item) => item.value !== "minimal" && item.value !== "max");

const THINKING_LABEL_MAP: Record<ThinkingLevel, string> = {
  off: "关闭",
  minimal: "极简",
  low: "轻量",
  medium: "均衡",
  high: "深度",
  xhigh: "极限",
  max: "最大",
};

export function getThinkingLevelLabel(level?: ThinkingLevel | null): string {
  if (!level) return "均衡";
  return THINKING_LABEL_MAP[level] ?? "均衡";
}

export type ExecutionSurface =
  "secretary" | "room" | "room_thread" | "room_team_task" | "task_session" | "agent_chat";

export type TaskStatus = "backlog" | "todo" | "in_progress" | "in_review" | "blocked";
export type TaskPriority = "urgent" | "high" | "medium" | "low";

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  backlog: "待规划",
  todo: "待办",
  in_progress: "进行中",
  in_review: "审核中",
  blocked: "已阻塞",
};

export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = {
  urgent: "紧急",
  high: "高",
  medium: "中",
  low: "低",
};

export interface ConnectorPresetItem {
  id: string;
  name: string;
  description: string;
  kind: "builtin" | "mcp-preset";
  brandHint: string;
  badgeText: string;
  defaultEnabledFor: readonly ExecutionSurface[];
}

export const BUILTIN_CONNECTOR_PRESETS: readonly ConnectorPresetItem[] = [
  {
    id: "workspace-ops",
    name: "工作区协作",
    description: "查看群聊进展、管理看板任务、发送群通知及调度任务执行会话（kova_* 工具）。",
    kind: "builtin",
    brandHint: "mcp",
    badgeText: "内置",
    defaultEnabledFor: [
      "secretary",
      "room",
      "room_thread",
      "room_team_task",
      "task_session",
      "agent_chat",
    ],
  },
  {
    id: "workspace-files",
    name: "工作区文件",
    description: "读写当前用户与工作区隔离存储（挂载卷 / RustFS S3）内的私有与共享文件。",
    kind: "builtin",
    brandHint: "pi",
    badgeText: "内置",
    defaultEnabledFor: [
      "secretary",
      "room",
      "room_thread",
      "room_team_task",
      "task_session",
      "agent_chat",
    ],
  },
  {
    id: "github",
    name: "GitHub",
    description: "关联仓库 Issue、Pull Request 与代码变更上下文（预置连接器开关）。",
    kind: "mcp-preset",
    brandHint: "github",
    badgeText: "预置 MCP",
    defaultEnabledFor: [],
  },
  {
    id: "mcp-context",
    name: "外部 MCP 服务",
    description: "预置通用 MCP 协议连接开关，后续可在设置中绑定远程 HTTP / 本地 Stdio 服务。",
    kind: "mcp-preset",
    brandHint: "mcp",
    badgeText: "预置 MCP",
    defaultEnabledFor: [],
  },
] as const;

export function getDefaultConnectorIdsForSurface(surface: ExecutionSurface): string[] {
  return BUILTIN_CONNECTOR_PRESETS.filter((item) => item.defaultEnabledFor.includes(surface)).map(
    (item) => item.id
  );
}

export function getDefaultWorkspaceConnectorIds(): string[] {
  return BUILTIN_CONNECTOR_PRESETS.filter((item) => item.kind === "builtin").map((item) => item.id);
}

export interface SessionExecutionPreferences {
  providerId?: string | null;
  modelId?: string | null;
  localModelIds?: Record<string, string | null>;
  localReasoningEfforts?: Record<string, string | null>;
  thinkingLevel?: ThinkingLevel;
  enabledConnectorIds?: string[];
}

export interface ExecutionModelOverride {
  providerId?: string;
  modelId?: string;
  runtimeId?: string;
  reasoningEffort?: string;
}

export type KovaSlashCommandId =
  "compact" | "session" | "new" | "model" | "thinking" | "connectors" | "settings";

export interface KovaSlashCommandDefinition {
  id: KovaSlashCommandId;
  name: KovaSlashCommandId;
  description: string;
  category: "会话" | "控制";
  requiresCloudSubstrate?: boolean;
  requiresResetHandler?: boolean;
}

export const KOVA_SLASH_COMMANDS: readonly KovaSlashCommandDefinition[] = [
  {
    id: "compact",
    name: "compact",
    description: "压缩当前会话上下文并生成摘要",
    category: "会话",
    requiresCloudSubstrate: true,
  },
  {
    id: "session",
    name: "session",
    description: "查看当前会话状态与沙箱指针信息",
    category: "会话",
    requiresCloudSubstrate: true,
  },
  {
    id: "new",
    name: "new",
    description: "重置并开启新的干净会话",
    category: "会话",
    requiresCloudSubstrate: true,
    requiresResetHandler: true,
  },
  {
    id: "model",
    name: "model",
    description: "切换当前对话使用的模型",
    category: "控制",
    requiresCloudSubstrate: true,
  },
  {
    id: "thinking",
    name: "thinking",
    description: "调整模型思考强度（Thinking effort）",
    category: "控制",
    requiresCloudSubstrate: true,
  },
  {
    id: "connectors",
    name: "connectors",
    description: "开关本会话启用的连接器",
    category: "控制",
    requiresCloudSubstrate: true,
  },
  {
    id: "settings",
    name: "settings",
    description: "打开工作区设置（模型服务商 / 运行时 / 连接器）",
    category: "控制",
  },
] as const;

export interface ContextUsageSnapshot {
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
}

export interface PiSessionStatsSnapshot {
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  totalMessages: number;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
  cost: number;
  contextUsage?: ContextUsageSnapshot | null;
}
