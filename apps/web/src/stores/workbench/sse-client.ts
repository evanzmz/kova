import type { ToolCallTrace } from "@/types/workbench";

export interface SseEventPacket {
  event: string;
  data: string;
}

export const activeRoomAbortControllers = new Map<string, AbortController>();
export const activeRoomThreadAbortControllers = new Map<string, AbortController>();
export const activeRoomTeamTaskAbortControllers = new Map<string, AbortController>();
export const activeTaskSessionAbortControllers = new Map<string, AbortController>();
export const activeSecretaryAbortControllers = new Map<string, AbortController>();
export const activeAgentChatAbortControllers = new Map<string, AbortController>();

let activeEventSource: EventSource | null = null;
let realtimeHasConnectedOnce = false;

export function getActiveEventSource(): EventSource | null {
  return activeEventSource;
}

export function setActiveEventSource(source: EventSource | null): void {
  activeEventSource = source;
}

export function closeActiveEventSource(): void {
  if (activeEventSource) {
    activeEventSource.close();
    activeEventSource = null;
  }
}

export function hasRealtimeConnectedOnce(): boolean {
  return realtimeHasConnectedOnce;
}

export function setRealtimeConnectedOnce(value: boolean): void {
  realtimeHasConnectedOnce = value;
}

export function parseSseChunk(buffer: string): { packets: SseEventPacket[]; remainder: string } {
  const blocks = buffer.split("\n\n");
  const remainder = blocks.pop() ?? "";
  const packets: SseEventPacket[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      packets.push({ event: eventName, data: dataLines.join("\n") });
    }
  }

  return { packets, remainder };
}

/**
 * Streams an SSE HTTP response body and invokes `onEvent` with each parsed JSON packet.
 */
export async function consumeSseResponse(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: string, parsed: unknown) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const { packets, remainder } = parseSseChunk(buffer);
    buffer = remainder;

    for (const packet of packets) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(packet.data);
      } catch {
        continue;
      }
      onEvent(packet.event, parsed);
    }
  }
}

export function sealOpenThinkingInTrace(existing: ToolCallTrace[]): ToolCallTrace[] {
  if (existing.length === 0) return existing;
  const last = existing[existing.length - 1];
  if (last.kind !== "thinking" || last.status !== "running") return existing;
  const next = [...existing];
  next[next.length - 1] = { ...last, status: "done" };
  return next;
}

export function appendThinkingToTrace(existing: ToolCallTrace[], delta: string): ToolCallTrace[] {
  if (!delta) return existing;
  const last = existing[existing.length - 1];
  if (last && last.kind === "thinking" && last.status === "running") {
    const next = [...existing];
    next[next.length - 1] = {
      ...last,
      text: `${last.text ?? ""}${delta}`,
    };
    return next;
  }
  if (!delta.trim()) return existing;
  const thinkingCount = existing.filter((item) => item.kind === "thinking").length;
  return [
    ...existing,
    {
      id: `think-${thinkingCount + 1}`,
      kind: "thinking",
      name: "thinking",
      status: "running",
      text: delta.replace(/^\n+/, ""),
    },
  ];
}

export function upsertToolCallTrace(
  existing: ToolCallTrace[],
  trace: ToolCallTrace
): ToolCallTrace[] {
  const next = sealOpenThinkingInTrace(existing);
  const idx = next.findIndex((item) => item.id === trace.id && item.kind !== "thinking");
  if (idx >= 0) {
    const prev = next[idx];
    const updated = [...next];
    updated[idx] = {
      ...prev,
      ...trace,
      kind: trace.kind ?? prev.kind ?? "tool",
      input: trace.input ?? prev.input,
      output: trace.output ?? prev.output,
      outputTruncated: trace.outputTruncated ?? prev.outputTruncated,
    };
    return updated;
  }
  return [...next, { ...trace, kind: trace.kind ?? "tool" }];
}
