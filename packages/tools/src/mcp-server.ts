#!/usr/bin/env node
import readline from "node:readline";
import { findKovaTool, listEnabledKovaTools } from "./registry.js";
import type { KovaToolContext } from "./types.js";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const SERVER_INFO = {
  name: "kova-mcp",
  version: "0.2.0",
};

function parseEnabledConnectorIds(): string[] | undefined {
  const raw = process.env.KOVA_ENABLED_CONNECTORS;
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*") return undefined;
  if (trimmed === "__none__") return [];
  return trimmed
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function readOptionalEnv(name: string): string | undefined {
  const val = process.env[name]?.trim();
  if (!val || val === "__none__") return undefined;
  return val;
}

function buildToolContext(): KovaToolContext {
  return {
    serverUrl: readOptionalEnv("KOVA_SERVER_URL"),
    runtimeToken: readOptionalEnv("KOVA_RUNTIME_TOKEN"),
    workspaceId: readOptionalEnv("KOVA_WORKSPACE_ID"),
    scopeType: readOptionalEnv("KOVA_SCOPE_TYPE"),
    scopeId: readOptionalEnv("KOVA_SCOPE_ID"),
    taskId: readOptionalEnv("KOVA_TASK_ID"),
    enabledConnectorIds: parseEnabledConnectorIds(),
    userVolumeDir: readOptionalEnv("KOVA_USER_VOLUME_DIR") || "/kova/user",
    workspaceVolumeDir: readOptionalEnv("KOVA_WORKSPACE_VOLUME_DIR") || "/kova/workspace",
  };
}

function writeResponse(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...payload })}\n`);
}

async function handleRequest(req: JsonRpcRequest): Promise<void> {
  const hasId = req.id !== undefined;

  if (req.method === "initialize") {
    if (!hasId) return;
    const requestedVersion =
      typeof req.params?.protocolVersion === "string" && req.params.protocolVersion.trim()
        ? req.params.protocolVersion.trim()
        : "2024-11-05";
    writeResponse({
      id: req.id,
      result: {
        protocolVersion: requestedVersion,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions:
          "Kova workspace MCP server: inspect rooms & messages, manage kanban tasks & comments, and read/write tenant volume files.",
      },
    });
    return;
  }

  if (req.method === "notifications/initialized" || req.method === "ping") {
    if (hasId) {
      writeResponse({ id: req.id, result: {} });
    }
    return;
  }

  if (req.method === "resources/list") {
    if (hasId) {
      writeResponse({ id: req.id, result: { resources: [] } });
    }
    return;
  }

  if (req.method === "prompts/list") {
    if (hasId) {
      writeResponse({ id: req.id, result: { prompts: [] } });
    }
    return;
  }

  if (req.method === "tools/list") {
    if (!hasId) return;
    const ctx = buildToolContext();
    const tools = listEnabledKovaTools(ctx.enabledConnectorIds).map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));
    writeResponse({ id: req.id, result: { tools } });
    return;
  }

  if (req.method === "tools/call") {
    if (!hasId) return;
    const ctx = buildToolContext();
    const name = typeof req.params?.name === "string" ? req.params.name : "";
    const args =
      req.params?.arguments && typeof req.params.arguments === "object"
        ? (req.params.arguments as Record<string, unknown>)
        : {};

    const tool = findKovaTool(name, ctx.enabledConnectorIds);
    if (!tool) {
      writeResponse({
        id: req.id,
        result: {
          isError: true,
          content: [{ type: "text", text: `工具不可用或未在当前会话启用: ${name}` }],
        },
      });
      return;
    }

    try {
      const result = await tool.execute(args, ctx);
      writeResponse({ id: req.id, result });
    } catch (error) {
      writeResponse({
        id: req.id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: error instanceof Error ? error.message : String(error),
            },
          ],
        },
      });
    }
    return;
  }

  if (hasId) {
    writeResponse({
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    });
  }
}

export function startKovaMcpStdioServer(): void {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      return;
    }
    void handleRequest(parsed);
  });
}

// Start automatically when launched directly as `kova-mcp`
const isMain = process.argv[1]?.endsWith("mcp-server.js") || process.argv[1]?.endsWith("kova-mcp");
if (isMain) {
  startKovaMcpStdioServer();
}
