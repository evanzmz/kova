#!/usr/bin/env node

import { probeLocalClis } from "./probe/index.js";
import { CLI_VERSION, loadSavedConfig, runDaemon } from "./transport/daemon.js";

function printHelp(): void {
  console.log(
    `
kova-runtime v${CLI_VERSION} — Kova 本地 / 云端沙箱 AI CLI 运行时桥接器

用法:
  kova-runtime connect --server <url> --token <mrt_...> [--cwd <dir>] [--name <label>]
  kova-runtime probe
  kova-runtime status

命令:
  connect   探测 Codex / Claude Code / Pi 并持续桥接到 Kova 控制面
  probe     仅探测已安装的 AI CLI 路径与版本
  status    查看已保存的连接配置 (~/.kova/runtime.json)

选项:
  --server, -s   Kova 控制面地址（例如 http://localhost:3000）
  --token,  -t   从 Kova「设置 → 运行时 → 连接本地机器」获取的 mrt_ 凭证
  --cwd,    -C   允许 CLI 执行的工作目录（默认当前目录）
  --name,   -n   显示在网页端的节点名称（默认本机 hostname）
  --kind         节点类型：local（默认）或 cloud-sandbox
  --version, -v  查看版本
  --help,   -h   显示帮助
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
    console.log(`@kova/runtime v${CLI_VERSION}`);
    return;
  }

  if (first === "probe") {
    const clis = await probeLocalClis();
    if (clis.length === 0) {
      console.log("未探测到 codex、claude 或 pi。");
      return;
    }
    console.log(`探测到 ${clis.length} 个 AI CLI:`);
    for (const cli of clis) {
      console.log(
        `  - ${cli.displayName} (${cli.provider})  v${cli.version ?? "unknown"}  ${cli.binaryPath}`
      );
    }
    return;
  }

  if (first === "status") {
    const saved = await loadSavedConfig();
    if (!saved) {
      console.log(
        "尚未保存连接配置。请先运行: kova-runtime connect --server <url> --token <mrt_...>"
      );
      return;
    }
    console.log("已保存的运行时连接配置:");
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
    const cwd = flags.cwd || flags.C || process.env.KOVA_RUNTIME_CWD || saved?.cwd || process.cwd();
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

    if (!server || !token) {
      console.error("缺少必填参数 --server 与 --token。");
      console.error("示例: kova-runtime connect --server http://localhost:3000 --token mrt_xxxx");
      process.exit(1);
    }

    await runDaemon({
      server,
      token,
      cwd,
      name,
      kind,
      sandboxId,
      machineId,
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
