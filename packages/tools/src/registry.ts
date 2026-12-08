import { BUILTIN_VOLUME_TOOLS } from "./builtin/volume-files.js";
import { BUILTIN_WORKSPACE_TOOLS } from "./builtin/workspace-ops.js";
import { CUSTOM_KOVA_TOOLS } from "./custom/index.js";
import type { KovaToolDefinition } from "./types.js";

export function listAllKovaTools(): KovaToolDefinition[] {
  return [...BUILTIN_WORKSPACE_TOOLS, ...BUILTIN_VOLUME_TOOLS, ...CUSTOM_KOVA_TOOLS];
}

/**
 * Filters tools according to an optional `enabledConnectorIds` allowlist.
 * - `undefined`: all tools enabled (default when not explicitly restricted).
 * - `string[]`: tools without a `connectorId` remain enabled, while connector-bound tools
 *   require their `connectorId` to be included.
 */
export function listEnabledKovaTools(enabledConnectorIds?: string[]): KovaToolDefinition[] {
  const all = listAllKovaTools();
  if (enabledConnectorIds === undefined) {
    return all;
  }
  const allowed = new Set(enabledConnectorIds);
  return all.filter((tool) => !tool.connectorId || allowed.has(tool.connectorId));
}

export function findKovaTool(
  name: string,
  enabledConnectorIds?: string[]
): KovaToolDefinition | undefined {
  return listEnabledKovaTools(enabledConnectorIds).find((tool) => tool.name === name);
}
