import { createInterface } from "node:readline";
import { isRuntimeReasoningEffort, type RuntimeModelOption } from "@kova/protocol";
import { killProcessTree, spawnIsolatedCli } from "../drivers/shared.js";
import { runWithConcurrency } from "./index.js";

const CATALOG_LIMIT = 100;
const PROBE_TIMEOUT_MS = 6_000;
const EFFORT_CACHE_MS = 10 * 60_000;
const commands = ["get_state", "get_available_models", "get_available_thinking_levels"] as const;
type Command = (typeof commands)[number];

interface PiModel {
  provider?: unknown;
  id?: unknown;
  name?: unknown;
  reasoning?: unknown;
}

interface PiResponse {
  id?: Command;
  type?: string;
  success?: boolean;
  data?: { model?: PiModel; thinkingLevel?: unknown; models?: PiModel[]; levels?: unknown[] };
}

interface PiCatalogEntry {
  provider: string;
  nativeId: string;
  key: string;
  name: string;
  reasoning: unknown;
}

type Efforts = Pick<RuntimeModelOption, "reasoningEfforts" | "automaticReasoningEffort">;
const cachedEfforts = new Map<
  string,
  { key: string; expires: number; models: Map<string, Efforts>; pending?: Promise<unknown> }
>();
interface PiCatalog {
  models: RuntimeModelOption[];
  defaultModel?: string;
}

function readModel(model?: PiModel): PiCatalogEntry | undefined {
  const provider = typeof model?.provider === "string" ? model.provider : "";
  const nativeId = typeof model?.id === "string" ? model.id : "";
  const key = `${provider}/${nativeId}`;
  if (!provider || provider.includes("/") || !nativeId || key.length > 200) return undefined;
  const name = typeof model?.name === "string" && model.name.trim() ? model.name : nativeId;
  return { provider, nativeId, key, name, reasoning: model?.reasoning };
}

function readPiState(binaryPath: string, cwd: string, model?: PiCatalogEntry) {
  return new Promise<Map<Command, PiResponse["data"]>>((resolve) => {
    const args = ["--mode", "rpc", "--no-session"];
    if (model) args.push("--provider", model.provider, "--model", model.nativeId);
    const child = spawnIsolatedCli(binaryPath, args, cwd);
    child.stderr.resume();
    const lines = createInterface({ input: child.stdout });
    const requested: readonly Command[] = model
      ? commands.filter((id) => id !== "get_available_models")
      : commands;
    const received = new Map<Command, PiResponse["data"]>();
    let finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      killProcessTree(child, { force: true });
      child.stdin.destroy();
      resolve(received);
    }
    const timer = setTimeout(finish, PROBE_TIMEOUT_MS);
    child.once("error", finish);
    child.once("close", finish);
    child.stdin.once("error", finish);
    lines.on("line", (line) => {
      let message: PiResponse;
      try {
        message = JSON.parse(line) as PiResponse;
      } catch {
        return;
      }
      if (message?.type !== "response" || !message.id || !requested.includes(message.id)) return;
      received.set(message.id, message.success ? message.data : undefined);
      if (received.size === requested.length) finish();
    });
    for (const id of requested) child.stdin.write(JSON.stringify({ id, type: id }) + "\n");
  });
}

function readEfforts(
  state: Awaited<ReturnType<typeof readPiState>>,
  model: PiCatalogEntry
): Efforts {
  const current = state.get("get_state");
  if (readModel(current?.model)?.key !== model.key) return {};
  const levels = state.get("get_available_thinking_levels")?.levels;
  if (!Array.isArray(levels)) return {};
  const reasoningEfforts = [...new Set(levels.filter(isRuntimeReasoningEffort))];
  const effort = current?.thinkingLevel;
  return {
    reasoningEfforts,
    automaticReasoningEffort:
      isRuntimeReasoningEffort(effort) && reasoningEfforts.includes(effort) ? effort : undefined,
  };
}

export async function probePiCatalog(
  binaryPath: string,
  cwd: string,
  cliVersion?: string,
  onEffortsReady?: (catalog: PiCatalog) => void
): Promise<PiCatalog | undefined> {
  const state = await readPiState(binaryPath, cwd);
  const available = state.get("get_available_models")?.models;
  const current = readModel(state.get("get_state")?.model);
  if (!Array.isArray(available)) return undefined;
  const entries = new Map<string, PiCatalogEntry>();
  if (current) entries.set(current.key, current);
  for (const item of available.slice(0, CATALOG_LIMIT)) {
    const model = readModel(item);
    if (model && entries.size < CATALOG_LIMIT && !entries.has(model.key)) {
      entries.set(model.key, model);
    }
  }
  const key = JSON.stringify([
    binaryPath,
    cwd,
    cliVersion,
    state.get("get_state")?.thinkingLevel,
    [...entries.values()],
  ]);
  let entry = cachedEfforts.get(binaryPath);
  if (!entry || entry.key !== key || entry.expires <= Date.now()) {
    entry = { key, expires: Date.now() + EFFORT_CACHE_MS, models: new Map() };
    cachedEfforts.set(binaryPath, entry);
  }
  const cache = entry;
  const missing = [...entries.values()].filter(
    (model) =>
      model.key !== current?.key && model.reasoning !== false && !cache.models.has(model.key)
  );
  if (
    !cache.pending &&
    missing.length &&
    Array.isArray(state.get("get_available_thinking_levels")?.levels)
  ) {
    // Startup flags select a model in a disposable process, without changing Pi defaults.
    cache.pending = runWithConcurrency(missing, 4, async (model) => {
      const details = await readPiState(binaryPath, cwd, model).catch(() => undefined);
      cache.models.set(model.key, details ? readEfforts(details, model) : {});
    }).finally(() => {
      cache.pending = undefined;
    });
  }
  const names = new Map<string, number>();
  for (const { name } of entries.values()) names.set(name, (names.get(name) ?? 0) + 1);
  const snapshot = (): PiCatalog => ({
    models: [...entries.values()].map((model) => ({
      id: model.key,
      name: names.get(model.name) === 1 ? model.name : `${model.name} · ${model.provider}`,
      ...(model.key === current?.key ? readEfforts(state, model) : cache.models.get(model.key)),
    })),
    defaultModel: current?.key,
  });
  if (onEffortsReady) void cache.pending?.then(() => onEffortsReady(snapshot()));
  else await cache.pending;
  return snapshot();
}
