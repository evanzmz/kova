import { getLocalCliBrandHint } from "@kova/protocol";
import type { CustomAgentItem, RuntimeMachineItem, TaskSession } from "@/types/workbench";

export interface TaskExecutorOption {
  value: string;
  label: string;
  shortLabel: string;
  subLabel: string;
  kind: "cloud" | "custom" | "local";
  agentId: string | null;
  runtimeId: string | null;
  brandHint: string | null;
  avatarText?: string;
  avatarTone?: CustomAgentItem["avatarTone"];
  online: boolean;
}

export function buildTaskExecutorOptions(params: {
  customAgents?: CustomAgentItem[];
  runtimeMachines: RuntimeMachineItem[];
  currentUserId?: string;
  ownerUserId?: string;
}): TaskExecutorOption[] {
  const { customAgents = [], runtimeMachines, currentUserId, ownerUserId } = params;
  const effectiveUserId = ownerUserId ?? currentUserId;

  const cloudHarness =
    runtimeMachines.find(
      (m) =>
        m.kind === "cloud-sandbox" &&
        (!effectiveUserId || !m.ownerUserId || m.ownerUserId === effectiveUserId)
    ) ?? runtimeMachines.find((m) => m.kind === "cloud-sandbox");

  const cloudState =
    cloudHarness?.sandboxState ?? (cloudHarness?.status === "online" ? "running" : "standby");

  const options: TaskExecutorOption[] = [
    {
      value: "__cloud__",
      label: "默认 Kova（云端）",
      shortLabel: "Kova",
      subLabel:
        cloudState === "running"
          ? "云端 Harness · 运行中"
          : cloudState === "starting"
            ? "云端 Harness · 启动中"
            : "云端 Harness · 自动拉起",
      kind: "cloud",
      agentId: null,
      runtimeId: null,
      brandHint: null,
      online: cloudState === "running",
    },
  ];

  for (const agent of customAgents) {
    if (
      agent.shareStatus !== "approved" &&
      agent.createdByUserId &&
      effectiveUserId &&
      agent.createdByUserId !== effectiveUserId
    ) {
      continue;
    }
    options.push({
      value: `custom:${agent.id}`,
      label: agent.name,
      shortLabel: agent.name,
      subLabel: agent.role?.trim() || "自定义智能体",
      kind: "custom",
      agentId: agent.id,
      runtimeId: null,
      brandHint: null,
      avatarText: agent.avatarText,
      avatarTone: agent.avatarTone,
      online: true,
    });
  }

  for (const machine of runtimeMachines) {
    if (machine.kind !== "local") continue;
    for (const rt of machine.runtimes) {
      options.push({
        value: `runtime:${rt.id}`,
        label: `${rt.displayName} (${machine.name})`,
        shortLabel: rt.displayName,
        subLabel: machine.status === "online" ? "本地在线" : "本地离线",
        kind: "local",
        agentId: null,
        runtimeId: rt.id,
        brandHint: getLocalCliBrandHint(rt.provider),
        online: machine.status === "online",
      });
    }
  }

  return options;
}

export function getTaskExecutorValueFromSession(
  session: Pick<TaskSession, "agentId" | "runtimeId">,
  options: TaskExecutorOption[]
): string {
  if (session.agentId) {
    const val = `custom:${session.agentId}`;
    if (options.some((opt) => opt.value === val)) return val;
  }
  if (session.runtimeId) {
    const val = `runtime:${session.runtimeId}`;
    if (options.some((opt) => opt.value === val)) return val;
  }
  return "__cloud__";
}

export function parseTaskExecutorValue(
  value: string,
  options: TaskExecutorOption[]
): { agentId: string | null; runtimeId: string | null; agentName: string } {
  const matched = options.find((opt) => opt.value === value);
  if (matched) {
    return {
      agentId: matched.agentId,
      runtimeId: matched.runtimeId,
      agentName: matched.shortLabel,
    };
  }
  if (value.startsWith("custom:")) {
    return {
      agentId: value.slice("custom:".length),
      runtimeId: null,
      agentName: "自定义智能体",
    };
  }
  if (value.startsWith("runtime:")) {
    return {
      agentId: null,
      runtimeId: value.slice("runtime:".length),
      agentName: "本地智能体",
    };
  }
  return { agentId: null, runtimeId: null, agentName: "Kova" };
}
