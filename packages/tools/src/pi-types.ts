/**
 * Zero-dependency structural types matching `@earendil-works/pi-coding-agent`'s ExtensionAPI.
 * Keeping these structural lets `@kova/tools` compile into standalone ESM with zero external
 * npm dependencies inside Podman / CubeSandbox images.
 */

export interface PiTextContent {
  type: "text";
  text: string;
}

export interface PiImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export type PiContentBlock = PiTextContent | PiImageContent;

export interface PiToolResult<TDetails = unknown> {
  content: PiContentBlock[];
  details?: TDetails;
  isError?: boolean;
  terminate?: boolean;
}

export interface PiToolDefinition {
  name: string;
  label: string;
  description: string;
  promptSnippet?: string;
  promptGuidelines?: string[];
  parameters: Record<string, unknown>;
  execute: (
    toolCallId: string,
    params: Record<string, unknown>,
    signal: AbortSignal | undefined,
    onUpdate: ((partial: PiToolResult) => void) | undefined,
    ctx: PiExtensionContext
  ) => Promise<PiToolResult>;
}

export interface PiExtensionContext {
  mode: "tui" | "rpc" | "json" | "print";
  hasUI: boolean;
  cwd: string;
  signal?: AbortSignal;
}

export interface PiSessionStartEvent {
  type: "session_start";
  reason: "startup" | "reload" | "new" | "resume" | "fork";
  previousSessionFile?: string;
}

export interface PiToolCallEvent {
  type: "tool_call";
  toolCallId: string;
  parentToolCallId?: string;
  toolName: string;
  input: Record<string, unknown>;
}

export interface PiToolCallEventResult {
  block?: boolean;
  reason?: string;
  terminate?: boolean;
}

export interface PiToolResultEvent {
  type: "tool_result";
  toolCallId: string;
  parentToolCallId?: string;
  toolName: string;
  input: Record<string, unknown>;
  content: PiContentBlock[];
  details: unknown;
  isError: boolean;
}

export interface PiToolResultEventResult {
  content?: PiContentBlock[];
  details?: unknown;
  isError?: boolean;
}

export interface PiExtensionAPI {
  on(
    event: "session_start",
    handler: (event: PiSessionStartEvent, ctx: PiExtensionContext) => Promise<void> | void
  ): () => void;
  on(
    event: "tool_call",
    handler: (
      event: PiToolCallEvent,
      ctx: PiExtensionContext
    ) => Promise<PiToolCallEventResult | void> | PiToolCallEventResult | void
  ): () => void;
  on(
    event: "tool_result",
    handler: (
      event: PiToolResultEvent,
      ctx: PiExtensionContext
    ) => Promise<PiToolResultEventResult | void> | PiToolResultEventResult | void
  ): () => void;
  registerTool(tool: PiToolDefinition): void;
  getActiveTools(): string[];
  setActiveTools(toolNames: string[]): void;
}
