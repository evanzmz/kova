export interface JsonSchemaProperty {
  type: "string" | "number" | "boolean" | "object" | "array";
  description?: string;
  enum?: readonly string[];
}

export interface KovaToolInputSchema {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
}

export interface KovaToolContext {
  serverUrl?: string;
  runtimeToken?: string;
  workspaceId?: string;
  scopeType?: string;
  scopeId?: string;
  taskId?: string;
  enabledConnectorIds?: string[];
  userVolumeDir: string;
  workspaceVolumeDir: string;
}

export interface KovaToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface KovaToolDefinition {
  name: string;
  description: string;
  category: "builtin" | "custom";
  /** Optional connector toggle ID (`workspace-ops`, `workspace-files`, etc.). */
  connectorId?: string;
  inputSchema: KovaToolInputSchema;
  execute: (args: Record<string, unknown>, ctx: KovaToolContext) => Promise<KovaToolResult>;
}
