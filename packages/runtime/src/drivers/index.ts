import type { ClaimedRun, DriverCallbacks, DriverResult, RuntimeBridgeContext } from "../types.js";
import { runClaudeDriver } from "./claude.js";
import { runCodexDriver } from "./codex.js";
import { runPiDriver } from "./pi.js";

export async function runCliDriver(
  run: ClaimedRun,
  cwd: string,
  bridge: RuntimeBridgeContext,
  signal: AbortSignal,
  callbacks: DriverCallbacks
): Promise<DriverResult> {
  switch (run.provider) {
    case "pi":
      return runPiDriver(run, cwd, bridge, signal, callbacks);
    case "codex":
      return runCodexDriver(run, cwd, bridge, signal, callbacks);
    case "claude":
      return runClaudeDriver(run, cwd, bridge, signal, callbacks);
    default:
      return {
        content: "",
        toolCalls: [],
        error: `不支持的 CLI provider: ${String(run.provider)}`,
      };
  }
}
