import type { KovaToolDefinition } from "../types.js";

/**
 * Custom Kova Tool Extension Point
 * ---------------------------------
 * Add your own domain/business tools here (e.g., DingTalk, GitHub, internal APIs,
 * custom context pullers, workflow actions). Any tool exported in `CUSTOM_KOVA_TOOLS`
 * is automatically registered in `@kova/tools`'s MCP Server and becomes available to
 * Cloud Harness Sandboxes AND local bridged CLIs (Pi / Codex / Claude Code).
 */
export const CUSTOM_KOVA_TOOLS: readonly KovaToolDefinition[] = [];
