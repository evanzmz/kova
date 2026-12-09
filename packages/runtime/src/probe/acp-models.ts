import { setTimeout as delay } from "node:timers/promises";
import type { LocalCliSpec, RuntimeReasoningOptions } from "@kova/protocol";
import {
  ACP_MODEL_CLIENT_CAPABILITIES,
  asAcpRecord,
  configureAcpSession,
  readAcpEfforts,
  readAcpModels,
  readAcpOptionsUpdate,
} from "../drivers/acp-models.js";
import { startAcpClient } from "../drivers/acp-rpc.js";
import { killProcessTree } from "../drivers/shared.js";
import { runWithConcurrency } from "./index.js";

const PROBE_TIMEOUT_MS = 6_000;
const EFFORT_CACHE_MS = 10 * 60_000;
type AcpCatalog = ReturnType<typeof readAcpModels> & { sessionReasoning?: RuntimeReasoningOptions };
const cachedEfforts = new Map<
  LocalCliSpec["provider"],
  {
    key: string;
    expires: number;
    models: Map<string, Partial<ReturnType<typeof readAcpEfforts>>>;
    pending?: Promise<unknown>;
  }
>();

async function withAcpSession<T>(
  binaryPath: string,
  args: readonly string[],
  cwd: string,
  version: string,
  timeout: number,
  inspect: (
    session: Record<string, unknown> | undefined,
    sessionId: string,
    request: ReturnType<typeof startAcpClient>["request"]
  ) => Promise<T> | T
) {
  const optionsBySession = new Map<string, unknown[]>();
  const acp = startAcpClient(binaryPath, args, cwd, (message) => {
    const update = readAcpOptionsUpdate(message);
    if (update) optionsBySession.set(update.sessionId, update.configOptions);
    if (message.id !== undefined && typeof message.method === "string") {
      acp.write({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: "Catalog probe" },
      });
    }
  });
  acp.child.stderr.resume();
  let sessionId: string | undefined;
  let sessionCapabilities: Record<string, unknown> | undefined;
  try {
    const initialized = asAcpRecord(
      await acp.request(
        "initialize",
        {
          protocolVersion: 1,
          clientInfo: { name: "kova-runtime", version },
          clientCapabilities: ACP_MODEL_CLIENT_CAPABILITIES,
        },
        timeout
      )
    );
    sessionCapabilities = asAcpRecord(
      asAcpRecord(initialized?.agentCapabilities)?.sessionCapabilities
    );
    const session = asAcpRecord(await acp.request("session/new", { cwd, mcpServers: [] }, timeout));
    const id = session?.sessionId ?? session?.session_id;
    if (typeof id !== "string" || !id) return undefined;
    sessionId = id;
    const snapshot = () => {
      const configOptions = optionsBySession.get(id);
      return configOptions ? { ...session, configOptions } : session;
    };
    if (!readAcpModels(snapshot()).models.length) {
      // Some agents announce the initial catalog after replying to session/new.
      await Promise.race([delay(600), acp.exited]);
    }
    return await inspect(snapshot(), id, acp.request);
  } finally {
    if (sessionId && sessionCapabilities?.close) {
      await acp.request("session/close", { sessionId }, 500).catch(() => undefined);
    }
    if (sessionId && sessionCapabilities?.delete) {
      await acp.request("session/delete", { sessionId }, 500).catch(() => undefined);
    }
    acp.close();
    killProcessTree(acp.child, { force: true });
  }
}

async function readSession(
  binaryPath: string,
  args: readonly string[],
  cwd: string,
  version: string,
  timeout: number
) {
  return withAcpSession(binaryPath, args, cwd, version, timeout, (session) => session);
}

export async function probeAcpCatalog(
  binaryPath: string,
  spec: LocalCliSpec,
  cwd: string,
  clientVersion: string,
  cliVersion?: string,
  onEffortsReady?: (catalog: AcpCatalog) => void
): Promise<AcpCatalog | undefined> {
  const args = spec.acpArgs ?? ["acp"];
  const timeout = spec.acpProbeTimeoutMs ?? PROBE_TIMEOUT_MS;
  const session = await readSession(binaryPath, args, cwd, clientVersion, timeout);
  if (!session) return undefined;
  const catalog = readAcpModels(session);
  const configured = catalog.models.find((model) => model.id === catalog.defaultModel);
  const currentEfforts = readAcpEfforts(session);
  const sessionReasoning =
    !configured && currentEfforts.reasoningEfforts?.length ? currentEfforts : undefined;
  if (configured) {
    if (currentEfforts.reasoningEfforts) Object.assign(configured, currentEfforts);
  }

  const modelFlag = spec.acpSessionFlags?.model;
  if (modelFlag || spec.acpProbeSessionModelOptions) {
    const key = JSON.stringify([binaryPath, cwd, cliVersion]);
    let cache = cachedEfforts.get(spec.provider);
    if (!cache || cache.key !== key || cache.expires <= Date.now()) {
      cache = { key, expires: Date.now() + EFFORT_CACHE_MS, models: new Map() };
      cachedEfforts.set(spec.provider, cache);
    }
    const recorded = cache.models;
    const alternatives = catalog.models.filter((model) => model !== configured);
    // Use session-only startup flags. Some agents persist ACP config changes globally.
    const missing = alternatives.filter(
      (model) => model.reasoningEfforts === undefined && !recorded.has(model.id)
    );
    if (missing.length > 0 && !cache.pending) {
      const pending = modelFlag
        ? runWithConcurrency(missing, 4, async (model) => {
            const selected = await readSession(
              binaryPath,
              [...args, modelFlag, model.id],
              cwd,
              clientVersion,
              timeout
            ).catch(() => undefined);
            const confirmed =
              readAcpModels(selected).defaultModel === model.id ? selected : undefined;
            recorded.set(model.id, readAcpEfforts(confirmed));
          })
        : withAcpSession(
            binaryPath,
            args,
            cwd,
            clientVersion,
            timeout,
            async (initial, id, request) => {
              let current: unknown = initial;
              for (const model of missing) {
                try {
                  current = await configureAcpSession(
                    request,
                    id,
                    current,
                    model.id,
                    undefined,
                    { model: false, effort: false },
                    timeout
                  );
                  // A session model switch can retain the preceding model's effort.
                  recorded.set(model.id, {
                    reasoningEfforts: readAcpEfforts(current).reasoningEfforts,
                  });
                } catch {
                  recorded.set(model.id, { reasoningEfforts: undefined });
                }
              }
            }
          ).catch(() => {
            for (const model of missing) {
              if (!recorded.has(model.id)) recorded.set(model.id, { reasoningEfforts: undefined });
            }
          });
      const currentCache = cache;
      cache.pending = pending.finally(() => {
        currentCache.pending = undefined;
      });
    }
    const snapshot = (): AcpCatalog => ({
      ...catalog,
      models: catalog.models.map((model) =>
        model === configured || model.reasoningEfforts !== undefined
          ? model
          : { ...model, ...recorded.get(model.id) }
      ),
      sessionReasoning,
    });
    if (onEffortsReady) void cache.pending?.then(() => onEffortsReady(snapshot()));
    else await cache.pending;
    return snapshot();
  }
  return { ...catalog, sessionReasoning };
}
