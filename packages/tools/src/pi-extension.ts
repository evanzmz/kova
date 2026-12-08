import { buildKovaToolContextFromEnv } from "./context.js";
import { registerOutputGuardHook } from "./hooks/output-guard.js";
import { registerSandboxInitHook } from "./hooks/sandbox-init.js";
import { registerSecurityGuardHook } from "./hooks/security-guard.js";
import type { PiExtensionAPI } from "./pi-types.js";
import { listEnabledKovaTools } from "./registry.js";
import type { KovaToolDefinition } from "./types.js";

function toHumanLabel(toolName: string): string {
  return toolName
    .replace(/^kova_/, "")
    .split("_")
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

function buildPromptSnippet(tool: KovaToolDefinition): string {
  return tool.description.length > 140 ? `${tool.description.slice(0, 137)}…` : tool.description;
}

/**
 * Native Pi Extension for Kova Cloud Harness Sandboxes & Pi CLI (`pi --extension /opt/kova-tools/dist/pi-extension.js`):
 * - Registers all enabled Kova workspace, tenant volume, and Agent Team Captain tools directly in-process
 *   via `pi.registerTool()` — zero MCP stdio subprocesses, zero `mcp.json` mutation.
 * - Attaches centralized sandbox lifecycle & flow-control hooks:
 *   1. `session_start` (`registerSandboxInitHook`): tenant volume & sandbox bootstrap
 *   2. `tool_call` (`registerSecurityGuardHook`): credential protection + Team workflow & schema guards
 *   3. `tool_result` (`registerOutputGuardHook`): secret redaction + huge-output protection
 */
export default function kovaPiExtension(pi: PiExtensionAPI): void {
  const getCtx = () => buildKovaToolContextFromEnv(process.env);
  const initialCtx = getCtx();

  // 1. Register lifecycle & interception hooks (always active inside Kova-managed Pi runs)
  registerSandboxInitHook(pi, getCtx);
  registerSecurityGuardHook(pi, getCtx);
  registerOutputGuardHook(pi, getCtx);

  // 2. Register all enabled Kova tools natively in-process
  const enabledTools = listEnabledKovaTools(initialCtx.enabledConnectorIds);
  for (const tool of enabledTools) {
    pi.registerTool({
      name: tool.name,
      label: toHumanLabel(tool.name),
      description: tool.description,
      promptSnippet: buildPromptSnippet(tool),
      parameters: tool.inputSchema as unknown as Record<string, unknown>,
      async execute(_toolCallId, params) {
        const liveCtx = getCtx();
        const result = await tool.execute(params ?? {}, liveCtx);
        if (result.isError) {
          const message =
            result.content
              .map((c) => c.text)
              .filter(Boolean)
              .join("\n") || `工具 ${tool.name} 执行失败`;
          throw new Error(message);
        }
        return {
          content: result.content,
          details: { tool: tool.name },
        };
      },
    });
  }
}
