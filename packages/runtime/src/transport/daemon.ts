import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getLocalCliDisplayName, type DaemonStreamEvent } from "@kova/protocol";
import { runCliDriver } from "../drivers/index.js";
import { probeLocalClisDetailed } from "../probe/index.js";
import type {
  ClaimedRun,
  DaemonRunEvent,
  RuntimeDaemonKind,
  SavedRuntimeConfig,
} from "../types.js";
import { browseLocalDirectories, resolveExecutionCwd } from "./directories.js";
import {
  fetchRemoteCliManifest,
  getInstalledBundleMeta,
  installUpdateFromServer,
  reexecSelfHostedCli,
} from "./updater.js";

export const CLI_VERSION = "0.2.0";
const CONFIG_DIR = path.join(os.homedir(), ".kova");
const CONFIG_FILE = path.join(CONFIG_DIR, "runtime.json");
const COMPLETE_RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 6000] as const;

function resolveMaxConcurrentRuns(): number {
  const raw = Number(process.env.KOVA_MAX_CONCURRENT_RUNS);
  if (Number.isFinite(raw) && raw >= 1) {
    return Math.min(16, Math.floor(raw));
  }
  return 4;
}

export async function loadSavedConfig(): Promise<SavedRuntimeConfig | null> {
  if (!existsSync(CONFIG_FILE)) return null;
  try {
    const raw = await readFile(CONFIG_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<SavedRuntimeConfig>;
    if (parsed.server && parsed.token) {
      return {
        server: parsed.server,
        token: parsed.token,
        machineId: parsed.machineId,
        kind: parsed.kind,
        sandboxId: parsed.sandboxId,
        name: parsed.name,
        cwd: parsed.cwd,
      };
    }
  } catch {
    // Ignore corrupt local config
  }
  return null;
}

export async function saveConfig(cfg: SavedRuntimeConfig): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true });
  await writeFile(CONFIG_FILE, JSON.stringify(cfg, null, 2), "utf8");
}

function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function parseSsePackets(buffer: string): {
  packets: Array<{ event: string; data: string }>;
  remainder: string;
} {
  const blocks = buffer.split("\n\n");
  const remainder = blocks.pop() ?? "";
  const packets: Array<{ event: string; data: string }> = [];

  for (const block of blocks) {
    if (!block.trim() || block.trim().startsWith(":")) continue;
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

export interface ConnectOptions {
  server: string;
  token: string;
  name?: string;
  cwd: string;
  kind?: RuntimeDaemonKind;
  sandboxId?: string;
  machineId?: string;
  noAutoUpdate?: boolean;
}

export async function runDaemon(options: ConnectOptions): Promise<void> {
  const server = normalizeServerUrl(options.server);
  const token = options.token.trim();
  const cwd = path.resolve(options.cwd);
  const kind: RuntimeDaemonKind = options.kind === "cloud-sandbox" ? "cloud-sandbox" : "local";
  const sandboxId = options.sandboxId?.trim() || undefined;
  const hostname = os.hostname();
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  let machineId = options.machineId;
  let stopping = false;
  let restartingForUpdate = false;
  let updatingInFlight = false;
  let pendingUpdate: { version: string; buildHash: string } | null = null;
  let announcedPendingUpdateHash: string | null = null;
  const attemptedUpdateHashes = new Set<string>();
  const localBundle = getInstalledBundleMeta();
  const autoUpdateEnabled =
    kind === "local" &&
    localBundle.isSelfHosted &&
    !options.noAutoUpdate &&
    process.env.KOVA_NO_AUTO_UPDATE !== "1";
  const activeRuns = new Map<string, AbortController>();
  const maxConcurrentRuns = resolveMaxConcurrentRuns();
  let claiming = false;
  let streamAbort: AbortController | null = null;
  let lastCliFingerprint = "";
  const discoveryIntervalMs = Math.max(
    15_000,
    Number(process.env.KOVA_DISCOVERY_INTERVAL_MS) || 120_000
  );

  const fingerprintClis = (
    clis: Array<{ provider: string; binaryPath: string; version?: string }>
  ): string =>
    clis
      .map((c) => `${c.provider}:${c.binaryPath}:${c.version ?? ""}`)
      .sort()
      .join("|");

  const log = (msg: string): void => {
    const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    console.log(`[kova-runtime ${ts}] ${msg}`);
  };

  const register = async (
    preProbed?: Awaited<ReturnType<typeof probeLocalClisDetailed>>
  ): Promise<void> => {
    const { clis, skipped } = preProbed ?? (await probeLocalClisDetailed());
    lastCliFingerprint = fingerprintClis(clis);

    log(
      clis.length > 0
        ? `探测到 ${clis.length} 个可用 AI CLI: ${clis.map((c) => `${c.provider}${c.version ? `(${c.version})` : ""}`).join(", ")}`
        : "暂未探测到可用的 AI CLI，运行节点仍会在线并每 2 分钟自动重新检测新安装的工具"
    );
    for (const s of skipped) {
      log(`已跳过 ${s.displayName} (${s.provider}): ${s.reason} [${s.binaryPath}]`);
    }

    const res = await fetch(`${server}/api/daemon/register`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        machineId,
        kind,
        sandboxId,
        name: options.name || hostname,
        hostname,
        os: process.platform,
        arch: process.arch,
        cwd,
        cliVersion: CLI_VERSION,
        clis,
      }),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `注册失败 (HTTP ${res.status})`);
    }

    const data = (await res.json()) as {
      machineId: string;
      workspaceId: string;
      runtimes: Array<{ id: string; provider: string; displayName: string }>;
    };
    machineId = data.machineId;

    await saveConfig({
      server,
      token,
      machineId,
      kind,
      sandboxId,
      name: options.name || hostname,
      cwd,
    });

    log(`已连接到 Kova (${server}) · kind=${kind} · machineId=${machineId} · 工作目录=${cwd}`);
  };

  const tryApplyPendingHotUpdate = async (): Promise<void> => {
    if (!autoUpdateEnabled || stopping || updatingInFlight || !pendingUpdate) return;
    if (activeRuns.size > 0) {
      if (announcedPendingUpdateHash !== pendingUpdate.buildHash) {
        announcedPendingUpdateHash = pendingUpdate.buildHash;
        log(
          `检测到服务端新版本 v${pendingUpdate.version} (${pendingUpdate.buildHash})，当前有 ${activeRuns.size} 个任务运行中，将在空闲后自动热更新...`
        );
      }
      return;
    }

    const target = pendingUpdate;
    updatingInFlight = true;
    attemptedUpdateHashes.add(target.buildHash);
    try {
      const manifest = await fetchRemoteCliManifest(server, 8_000);
      if (!manifest || manifest.buildHash === localBundle.buildHash) {
        pendingUpdate = null;
        return;
      }

      log(
        `检测到服务端新版本 v${manifest.version} (${localBundle.buildHash ?? "unknown"} → ${manifest.buildHash})，正在空闲热更新...`
      );
      await installUpdateFromServer(server, manifest);
      log(`新版本 v${manifest.version} (${manifest.buildHash}) 已就绪，正在无缝重启守护进程...`);
      restartingForUpdate = true;
      pendingUpdate = null;
      shutdown();
    } catch (err) {
      pendingUpdate = null;
      log(
        `自动热更新失败（将继续保持当前版本运行，可稍后执行 kova-runtime update）: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      updatingInFlight = false;
    }
  };

  const sendHeartbeat = async (): Promise<void> => {
    if (!machineId || stopping) return;
    try {
      const res = await fetch(`${server}/api/daemon/heartbeat`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          machineId,
          runningCount: activeRuns.size,
          activeRunIds: Array.from(activeRuns.keys()),
        }),
      });
      if (res.status === 404) {
        log("服务端未找到当前机器记录，正在重新注册...");
        await register();
      } else if (res.status === 401) {
        log("凭证已失效或被吊销，停止运行时桥接。");
        shutdown();
      } else if (res.ok && autoUpdateEnabled) {
        const body = (await res.json().catch(() => ({}))) as {
          latestCliVersion?: string;
          latestCliBuildHash?: string;
        };
        const nextHash = body.latestCliBuildHash?.trim();
        if (
          nextHash &&
          nextHash !== localBundle.buildHash &&
          !attemptedUpdateHashes.has(nextHash)
        ) {
          pendingUpdate = {
            version: body.latestCliVersion?.trim() || CLI_VERSION,
            buildHash: nextHash,
          };
          void tryApplyPendingHotUpdate();
        }
      }
    } catch (err) {
      log(`心跳上报失败（将自动重试）: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const postRunCompleteWithRetry = async (
    runId: string,
    payload: Record<string, unknown>
  ): Promise<void> => {
    const url = `${server}/api/daemon/runs/${encodeURIComponent(runId)}/complete`;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= COMPLETE_RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        });
        if (
          res.ok ||
          (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)
        ) {
          return;
        }
        lastErr = new Error(`HTTP ${res.status}`);
      } catch (err) {
        lastErr = err;
      }
      const delayMs = COMPLETE_RETRY_DELAYS_MS[attempt];
      if (delayMs === undefined) break;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    log(
      `任务完成回调重试耗尽 run=${runId}: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`
    );
  };

  const executeRun = async (run: ClaimedRun): Promise<void> => {
    const controller = new AbortController();
    activeRuns.set(run.id, controller);
    void sendHeartbeat();

    const providerLabel =
      kind === "cloud-sandbox" ? "云端 Harness" : getLocalCliDisplayName(run.provider);

    log(`开始执行任务 run=${run.id} (${providerLabel}, scope=${run.scopeId})`);

    const eventQueue: DaemonRunEvent[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let flushing = Promise.resolve();

    const flushEvents = (): Promise<void> => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = undefined;
      }
      if (eventQueue.length === 0) return flushing;
      const batch = eventQueue.splice(0, eventQueue.length);
      flushing = flushing
        .then(async () => {
          await fetch(`${server}/api/daemon/runs/${encodeURIComponent(run.id)}/events`, {
            method: "POST",
            headers,
            body: JSON.stringify({ events: batch }),
          });
        })
        .catch(() => {
          // Best-effort live streaming batch
        });
      return flushing;
    };

    const enqueueEvent = (ev: DaemonRunEvent, immediate = false): void => {
      eventQueue.push(ev);
      if (immediate) {
        void flushEvents();
      } else if (!flushTimer) {
        flushTimer = setTimeout(() => {
          void flushEvents();
        }, 80);
      }
    };

    let modelLabel: string | undefined;

    try {
      const resolvedCwd = resolveExecutionCwd(run.cwd, cwd, kind);
      if (!resolvedCwd.ok) {
        log(`任务工作目录校验失败 run=${run.id}: ${resolvedCwd.error}`);
        await postRunCompleteWithRetry(run.id, {
          status: "failed",
          agentName: providerLabel,
          error: resolvedCwd.error,
        });
        return;
      }

      const result = await runCliDriver(
        run,
        resolvedCwd.cwd,
        { serverUrl: server, runtimeToken: token, runToken: run.runToken, kind },
        controller.signal,
        {
          onDelta: (text) => enqueueEvent({ type: "delta", text }),
          onThinking: (text) => enqueueEvent({ type: "thinking", text }),
          onTool: (trace) => enqueueEvent({ type: "tool", trace }, true),
          onFileAsset: (filePath, sourceTool) =>
            enqueueEvent({ type: "file_asset", filePath, sourceTool }, true),
          onModelLabel: (label) => {
            modelLabel = label;
          },
        }
      );

      await flushEvents();

      const finalStatus = controller.signal.aborted
        ? "cancelled"
        : result.error
          ? "failed"
          : "completed";

      await postRunCompleteWithRetry(run.id, {
        status: finalStatus,
        content: result.content,
        ...(result.thinking ? { thinking: result.thinking } : {}),
        toolCalls: result.toolCalls,
        modelLabel: result.modelLabel ?? modelLabel,
        agentName: providerLabel,
        externalSessionId: result.externalSessionId,
        error: result.error,
      });

      log(
        `任务完成 run=${run.id} status=${finalStatus}${result.error ? ` error=${result.error}` : ""}`
      );
    } catch (error) {
      await flushEvents();
      const message = error instanceof Error ? error.message : String(error);
      await postRunCompleteWithRetry(run.id, {
        status: controller.signal.aborted ? "cancelled" : "failed",
        agentName: providerLabel,
        error: message,
      }).catch(() => {});
      log(`任务异常 run=${run.id}: ${message}`);
    } finally {
      activeRuns.delete(run.id);
      void sendHeartbeat();
      if (!stopping) {
        if (pendingUpdate) {
          void tryApplyPendingHotUpdate();
        } else {
          void drainClaimQueue();
        }
      }
    }
  };

  const drainClaimQueue = async (): Promise<void> => {
    if (claiming || stopping || pendingUpdate || !machineId) return;
    claiming = true;
    try {
      while (!stopping && activeRuns.size < maxConcurrentRuns) {
        const res = await fetch(`${server}/api/daemon/claim`, {
          method: "POST",
          headers,
          body: JSON.stringify({ machineId }),
        });
        if (!res.ok) break;
        const data = (await res.json()) as { run: ClaimedRun | null };
        if (!data.run) break;
        void executeRun(data.run);
      }
    } catch {
      // Retry on next wakeup or poll
    } finally {
      claiming = false;
    }
  };

  const runSseLoop = async (): Promise<void> => {
    let backoffMs = 1000;
    while (!stopping) {
      if (!machineId) break;
      streamAbort = new AbortController();
      try {
        const res = await fetch(
          `${server}/api/daemon/stream?machineId=${encodeURIComponent(machineId)}`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: "text/event-stream",
            },
            signal: streamAbort.signal,
          }
        );

        if (res.status === 401) {
          log("守护通道鉴权失败（凭证已吊销），退出。");
          shutdown();
          return;
        }
        if (!res.ok || !res.body) {
          throw new Error(`SSE 连接失败 (HTTP ${res.status})`);
        }

        backoffMs = 1000;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        void drainClaimQueue();

        while (!stopping) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { packets, remainder } = parseSsePackets(buffer);
          buffer = remainder;

          for (const packet of packets) {
            if (packet.event === "connected") {
              log("实时唤醒通道已建立，等待云端派发任务...（按 Ctrl+C 退出）");
              continue;
            }
            if (packet.event === "daemon") {
              try {
                const payload = JSON.parse(packet.data) as DaemonStreamEvent;
                if (payload.type === "run_available") {
                  void drainClaimQueue();
                } else if (payload.type === "run_abort") {
                  const active = activeRuns.get(payload.runId);
                  if (active) {
                    log(`收到停止信号，正在中断 run=${payload.runId}`);
                    active.abort();
                  }
                } else if (payload.type === "fs_list" && payload.requestId && machineId) {
                  void browseLocalDirectories({
                    targetPath: payload.path,
                    action: payload.action,
                    folderName: payload.folderName,
                    startupCwd: cwd,
                  })
                    .then((result) =>
                      fetch(`${server}/api/daemon/fs-result`, {
                        method: "POST",
                        headers,
                        body: JSON.stringify({
                          machineId,
                          requestId: payload.requestId,
                          result,
                        }),
                      })
                    )
                    .catch(() => {
                      // Best-effort directory browse callback
                    });
                }
              } catch {
                // Ignore malformed payload
              }
            }
          }
        }
      } catch (err) {
        if (stopping) break;
        log(
          `唤醒通道断开（${err instanceof Error ? err.message : String(err)}），${Math.round(backoffMs / 1000)}s 后重连...`
        );
      }

      if (!stopping) {
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 15_000);
      }
    }
  };

  const timers: ReturnType<typeof setInterval>[] = [];

  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    for (const timer of timers) {
      clearInterval(timer);
    }
    timers.length = 0;
    streamAbort?.abort();
    for (const ctrl of activeRuns.values()) {
      ctrl.abort();
    }
  };

  process.once("SIGINT", () => {
    log("收到退出信号，正在停止运行时桥接...");
    shutdown();
  });
  process.once("SIGTERM", () => {
    log("收到终止信号，正在停止运行时桥接...");
    shutdown();
  });

  const checkCliDiscovery = async (): Promise<void> => {
    if (stopping || !machineId) return;
    try {
      const probed = await probeLocalClisDetailed();
      const nextFp = fingerprintClis(probed.clis);
      if (nextFp !== lastCliFingerprint) {
        log("检测到本机 AI CLI 集合或版本变化，正在热同步注册到 Kova...");
        await register(probed);
      }
    } catch (err) {
      log(`周期 CLI 探测失败（稍后重试）: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  await register();

  timers.push(
    setInterval(() => {
      void sendHeartbeat();
    }, 15_000),
    setInterval(() => {
      void drainClaimQueue();
    }, 10_000),
    setInterval(() => {
      void checkCliDiscovery();
    }, discoveryIntervalMs)
  );

  await runSseLoop();

  if (restartingForUpdate) {
    await reexecSelfHostedCli();
  }
}
