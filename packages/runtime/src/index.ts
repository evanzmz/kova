#!/usr/bin/env node

import { existsSync } from "node:fs";
import { clearShellResolveCache, probeLocalClisDetailed } from "./probe/index.js";
import { CLI_VERSION, loadSavedConfig, runDaemon } from "./transport/daemon.js";
import {
  getInstalledBundleMeta,
  maybeAutoUpdateOnStartup,
  runManualUpdate,
} from "./transport/updater.js";

function printHelp(): void {
  const meta = getInstalledBundleMeta();
  const versionLabel = meta.buildHash ? `v${CLI_VERSION} (${meta.buildHash})` : `v${CLI_VERSION}`;
  console.log(
    `
kova-runtime ${versionLabel} — Kova 本地 / 云端沙箱 AI CLI 运行时桥接器

用法:
  kova-runtime connect --server <url> --token <mrt_...> [--cwd <dir>] [--name <label>]
  kova-runtime update [--server <url>] [--force]
  kova-runtime probe
  kova-runtime status

命令:
  connect   探测本机全部受支持的 AI CLI（31 款）并持续桥接到 Kova 控制面（支持免重启自动发现新安装 CLI 与自动更新）
  update    从 Kova 服务端拉取并更新至最新版 CLI
  probe     仅探测已安装的 AI CLI 路径、版本与版本门禁跳过原因
  status    查看已保存的连接配置 (~/.kova/runtime.json)

选项:
  --server, -s      Kova 控制面地址（例如 http://localhost:3000）
  --token,  -t      从 Kova「设置 → 运行时 → 添加机器」获取的 mrt_ 凭证
  --cwd,    -C      允许 CLI 执行的工作目录（默认当前目录）
  --name,   -n      显示在网页端的节点名称（默认本机 hostname）
  --kind            节点类型：local（默认）或 cloud-sandbox
  --no-auto-update  禁用启动与运行期自动更新（也可用 KOVA_NO_AUTO_UPDATE=1）
  --force           强制重新下载并覆盖安装（用于 update）
  --version, -v     查看版本
  --help,   -h      显示帮助
`.trim()
  );
}

function parseFlags(args: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("-")) continue;

    const eqIdx = arg.indexOf("=");
    if (eqIdx > 0) {
      const key = arg.slice(0, eqIdx).replace(/^-+/, "");
      flags[key] = arg.slice(eqIdx + 1);
      continue;
    }

    const key = arg.replace(/^-+/, "");
    const next = args[i + 1];
    if (next && !next.startsWith("-")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = "true";
    }
  }
  return flags;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const first = argv[0];

  if (!first || first === "-h" || first === "--help" || first === "help") {
    printHelp();
    return;
  }
  if (first === "-v" || first === "--version") {
    const meta = getInstalledBundleMeta();
    const suffix = meta.buildHash ? ` (${meta.buildHash})` : "";
    console.log(`@kova/runtime v${CLI_VERSION}${suffix}`);
    return;
  }

  if (first === "update") {
    const flags = parseFlags(argv.slice(1));
    const saved = await loadSavedConfig();
    await runManualUpdate({
      serverUrl: flags.server || flags.s,
      savedServerUrl: saved?.server,
      force: flags.force === "true",
    });
    return;
  }

  if (first === "probe") {
    clearShellResolveCache();
    const { clis, skipped } = await probeLocalClisDetailed({ forceRefreshShellCache: true });
    if (clis.length === 0 && skipped.length === 0) {
      console.log("未探测到任何受支持的 AI CLI（请确认已安装并加入 PATH）。");
      return;
    }
    if (clis.length > 0) {
      console.log(`探测到 ${clis.length} 个可用 AI CLI:`);
      for (const cli of clis) {
        console.log(
          `  - ${cli.displayName} (${cli.provider})  v${cli.version ?? "unknown"}  ${cli.binaryPath}`
        );
      }
    } else {
      console.log("未探测到满足版本要求的可用 AI CLI。");
    }
    if (skipped.length > 0) {
      console.log(`\n已跳过 ${skipped.length} 个 CLI（未满足最低版本或无法解析版本）:`);
      for (const item of skipped) {
        console.log(
          `  - ${item.displayName} (${item.provider})  ${item.reason}  ${item.binaryPath}`
        );
      }
    }
    return;
  }

  if (first === "status") {
    const saved = await loadSavedConfig();
    const meta = getInstalledBundleMeta();
    if (!saved) {
      console.log(
        "尚未保存连接配置。请先运行: kova-runtime connect --server <url> --token <mrt_...>"
      );
      return;
    }
    console.log("已保存的运行时连接配置:");
    console.log(
      `  CLI 版本: v${CLI_VERSION}${meta.buildHash ? ` (${meta.buildHash})` : ""}${meta.isSelfHosted ? " [自托管安装]" : " [开发模式]"}`
    );
    console.log(`  服务端:   ${saved.server}`);
    console.log(`  机器名:   ${saved.name ?? "-"}`);
    console.log(`  Machine:  ${saved.machineId ?? "-"}`);
    console.log(`  工作目录: ${saved.cwd ?? process.cwd()}`);
    console.log(`  凭证前缀: ${saved.token.slice(0, 12)}...`);
    return;
  }

  if (first === "connect") {
    const flags = parseFlags(argv.slice(1));
    const saved = await loadSavedConfig();

    const server = flags.server || flags.s || process.env.KOVA_SERVER_URL || saved?.server;
    const token = flags.token || flags.t || process.env.KOVA_RUNTIME_TOKEN || saved?.token;
    const savedCwd = saved?.cwd && existsSync(saved.cwd) ? saved.cwd : undefined;
    const cwd = flags.cwd || flags.C || process.env.KOVA_RUNTIME_CWD || savedCwd || process.cwd();
    const name = flags.name || flags.n || process.env.KOVA_RUNTIME_NAME || saved?.name;
    const rawKind = flags.kind || process.env.KOVA_RUNTIME_KIND || saved?.kind;
    const kind = rawKind === "cloud-sandbox" ? "cloud-sandbox" : "local";
    const sandboxId =
      flags["sandbox-id"] || flags.sandboxId || process.env.KOVA_SANDBOX_ID || saved?.sandboxId;
    const machineId =
      flags["machine-id"] ||
      flags.machineId ||
      process.env.KOVA_MACHINE_ID ||
      (server === saved?.server && token === saved?.token ? saved?.machineId : undefined);

    const noAutoUpdate = flags["no-auto-update"] === "true";

    if (!server || !token) {
      console.error("缺少必填参数 --server 与 --token。");
      console.error("示例: kova-runtime connect --server http://localhost:3000 --token mrt_xxxx");
      process.exit(1);
    }

    await maybeAutoUpdateOnStartup(server, { kind, noAutoUpdate });

    await runDaemon({
      server,
      token,
      cwd,
      name,
      kind,
      sandboxId,
      machineId,
      noAutoUpdate,
    });
    return;
  }

  console.error(`未知命令: ${first}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error("[kova-runtime] 致命错误:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
