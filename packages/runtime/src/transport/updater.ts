import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const KOVA_HOME_DIR = path.join(os.homedir(), ".kova");
export const SELF_HOSTED_CLI_DIR = path.join(KOVA_HOME_DIR, "cli");
const INSTALL_SOURCE_FILE = path.join(SELF_HOSTED_CLI_DIR, "install-source.json");

export interface RemoteCliManifest {
  version: string;
  buildHash: string;
  sha256: string;
  size: number;
  builtAt?: string;
}

export interface InstalledBundleMeta {
  isSelfHosted: boolean;
  bundleRoot: string;
  version: string | null;
  buildHash: string | null;
  builtAt: string | null;
}

function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function resolveRealOrAbs(targetPath: string): string {
  try {
    return realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

/**
 * Inspects the running CLI's bundle metadata and determines whether it was installed
 * via the self-hosted installer (`~/.kova/cli`) rather than a monorepo checkout or container image.
 */
export function getInstalledBundleMeta(): InstalledBundleMeta {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  // Expected path inside bundle: <bundleRoot>/packages/runtime/dist/transport/updater.js
  const bundleRoot = path.resolve(currentDir, "../../../..");
  const isSelfHosted = resolveRealOrAbs(bundleRoot) === resolveRealOrAbs(SELF_HOSTED_CLI_DIR);

  const metaPath = path.join(bundleRoot, "bundle-meta.json");
  if (existsSync(metaPath)) {
    try {
      const parsed = JSON.parse(readFileSync(metaPath, "utf8")) as Partial<{
        version: string;
        buildHash: string;
        builtAt: string;
      }>;
      return {
        isSelfHosted,
        bundleRoot,
        version: typeof parsed.version === "string" ? parsed.version : null,
        buildHash: typeof parsed.buildHash === "string" ? parsed.buildHash : null,
        builtAt: typeof parsed.builtAt === "string" ? parsed.builtAt : null,
      };
    } catch {
      // Ignore malformed bundle metadata
    }
  }

  return {
    isSelfHosted,
    bundleRoot,
    version: null,
    buildHash: null,
    builtAt: null,
  };
}

export function readInstallSourceServerUrl(): string | null {
  if (!existsSync(INSTALL_SOURCE_FILE)) return null;
  try {
    const parsed = JSON.parse(readFileSync(INSTALL_SOURCE_FILE, "utf8")) as {
      serverUrl?: unknown;
    };
    if (typeof parsed.serverUrl === "string" && parsed.serverUrl.trim()) {
      return normalizeServerUrl(parsed.serverUrl);
    }
  } catch {
    // Ignore malformed metadata
  }
  return null;
}

export async function fetchRemoteCliManifest(
  serverUrl: string,
  timeoutMs = 5_000
): Promise<RemoteCliManifest | null> {
  const base = normalizeServerUrl(serverUrl);
  if (!base) return null;

  try {
    const res = await fetch(`${base}/api/cli/version`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<RemoteCliManifest>;
    if (
      typeof data.version === "string" &&
      typeof data.buildHash === "string" &&
      typeof data.sha256 === "string" &&
      typeof data.size === "number"
    ) {
      return {
        version: data.version,
        buildHash: data.buildHash,
        sha256: data.sha256,
        size: data.size,
        builtAt: typeof data.builtAt === "string" ? data.builtAt : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function installUpdateFromServer(
  serverUrl: string,
  manifest: RemoteCliManifest
): Promise<void> {
  const base = normalizeServerUrl(serverUrl);
  const res = await fetch(`${base}/api/cli/bundle`, {
    method: "GET",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    throw new Error(`下载更新包失败 (HTTP ${res.status})`);
  }

  const archiveBuffer = Buffer.from(await res.arrayBuffer());
  const actualSha256 = createHash("sha256").update(archiveBuffer).digest("hex");
  if (manifest.sha256 && actualSha256 !== manifest.sha256) {
    throw new Error(
      `更新包 SHA-256 校验失败（期望 ${manifest.sha256.slice(0, 12)}，实际 ${actualSha256.slice(0, 12)}）`
    );
  }

  const tmpArchive = path.join(KOVA_HOME_DIR, `.cli-download-${process.pid}.tar.gz`);
  const stagingDir = path.join(KOVA_HOME_DIR, `.cli-staging-${process.pid}`);
  const backupDir = path.join(KOVA_HOME_DIR, `.cli-prev-${process.pid}`);

  await mkdir(KOVA_HOME_DIR, { recursive: true });
  await rm(stagingDir, { recursive: true, force: true });
  await rm(backupDir, { recursive: true, force: true });

  try {
    await writeFile(tmpArchive, archiveBuffer);
    await mkdir(stagingDir, { recursive: true });

    const tarRes = spawnSync("tar", ["-xzf", tmpArchive, "-C", stagingDir], {
      encoding: "utf8",
      timeout: 20_000,
    });
    if (tarRes.error || tarRes.status !== 0) {
      const detail = tarRes.stderr?.trim() || tarRes.error?.message || `exit ${tarRes.status}`;
      throw new Error(`解压更新包失败: ${detail}`);
    }

    const nextEntry = path.join(stagingDir, "packages", "runtime", "dist", "index.js");
    if (!existsSync(nextEntry)) {
      throw new Error("更新包结构不完整（缺少 packages/runtime/dist/index.js）");
    }

    await writeFile(
      path.join(stagingDir, "install-source.json"),
      `${JSON.stringify(
        {
          serverUrl: base,
          version: manifest.version,
          buildHash: manifest.buildHash,
          sha256: manifest.sha256,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      )}\n`,
      "utf8"
    );

    const hadExisting = existsSync(SELF_HOSTED_CLI_DIR);
    if (hadExisting) {
      await rename(SELF_HOSTED_CLI_DIR, backupDir);
    }

    try {
      await rename(stagingDir, SELF_HOSTED_CLI_DIR);
    } catch (swapErr) {
      if (hadExisting && existsSync(backupDir) && !existsSync(SELF_HOSTED_CLI_DIR)) {
        await rename(backupDir, SELF_HOSTED_CLI_DIR).catch(() => {});
      }
      throw swapErr;
    }

    await rm(backupDir, { recursive: true, force: true }).catch(() => {});
  } finally {
    await rm(tmpArchive, { force: true }).catch(() => {});
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function reexecSelfHostedCli(argv = process.argv.slice(2)): Promise<never> {
  const entry = path.join(SELF_HOSTED_CLI_DIR, "packages", "runtime", "dist", "index.js");
  const child = spawn(process.execPath, [entry, ...argv], {
    stdio: "inherit",
    env: {
      ...process.env,
      KOVA_AUTO_UPDATED: "1",
    },
  });

  const forwardSignal = (sig: NodeJS.Signals) => {
    try {
      child.kill(sig);
    } catch {
      // Ignore
    }
  };
  process.on("SIGINT", forwardSignal);
  process.on("SIGTERM", forwardSignal);

  return new Promise<never>(() => {
    child.once("exit", (code, signal) => {
      process.off("SIGINT", forwardSignal);
      process.off("SIGTERM", forwardSignal);
      if (signal) {
        process.exit(1);
      }
      process.exit(code ?? 0);
    });
    child.once("error", (err) => {
      console.error("[kova-runtime] 重启新版本失败:", err.message);
      process.exit(1);
    });
  });
}

export async function maybeAutoUpdateOnStartup(
  serverUrl: string,
  options: { kind: "local" | "cloud-sandbox"; noAutoUpdate?: boolean }
): Promise<void> {
  if (
    options.kind === "cloud-sandbox" ||
    options.noAutoUpdate ||
    process.env.KOVA_NO_AUTO_UPDATE === "1" ||
    process.env.KOVA_AUTO_UPDATED === "1"
  ) {
    return;
  }

  const local = getInstalledBundleMeta();
  if (!local.isSelfHosted) {
    return;
  }

  const remote = await fetchRemoteCliManifest(serverUrl, 4_000);
  if (!remote || !remote.buildHash || remote.buildHash === local.buildHash) {
    return;
  }

  console.log(
    `[kova-runtime] 检测到服务端新版本 v${remote.version} (${local.buildHash ?? "unknown"} → ${remote.buildHash})，正在自动更新...`
  );
  try {
    await installUpdateFromServer(serverUrl, remote);
    console.log(
      `[kova-runtime] 已自动更新至 v${remote.version} (${remote.buildHash})，正在启动...`
    );
  } catch (err) {
    console.warn(
      `[kova-runtime] 自动更新失败（将继续使用当前版本）: ${err instanceof Error ? err.message : String(err)}`
    );
    return;
  }

  await reexecSelfHostedCli();
}

export async function runManualUpdate(options: {
  serverUrl?: string;
  savedServerUrl?: string;
  force?: boolean;
}): Promise<void> {
  const local = getInstalledBundleMeta();
  const serverUrl =
    options.serverUrl?.trim() ||
    process.env.KOVA_SERVER_URL?.trim() ||
    readInstallSourceServerUrl() ||
    options.savedServerUrl?.trim() ||
    "";

  if (!serverUrl) {
    console.error("无法确定 Kova 服务端地址。请指定 --server <url> 参数：");
    console.error("示例: kova-runtime update --server http://your-server:3000");
    process.exit(1);
  }

  const normalizedServer = normalizeServerUrl(serverUrl);
  console.log(`[kova-runtime] 正在检查更新 (${normalizedServer})...`);

  const remote = await fetchRemoteCliManifest(normalizedServer, 8_000);
  if (!remote) {
    console.error(`[kova-runtime] 无法从 ${normalizedServer}/api/cli/version 获取版本清单。`);
    process.exit(1);
  }

  if (!options.force && local.isSelfHosted && local.buildHash === remote.buildHash) {
    console.log(
      `[kova-runtime] 当前已是最新版本：v${remote.version} (${remote.buildHash})，无需更新。`
    );
    return;
  }

  console.log(
    `[kova-runtime] 正在下载 v${remote.version} (${remote.buildHash}, ${(remote.size / 1024).toFixed(1)} KB)...`
  );
  await installUpdateFromServer(normalizedServer, remote);
  console.log(`[kova-runtime] ✓ 更新完成：v${remote.version} (${remote.buildHash})`);
  if (!local.isSelfHosted) {
    console.log(
      `[kova-runtime] 提示：安装包已写入 ${SELF_HOSTED_CLI_DIR}（当前运行于仓库开发模式）。`
    );
  }
}
