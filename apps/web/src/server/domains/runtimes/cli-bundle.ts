import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export interface CliBundleManifest {
  version: string;
  buildHash: string;
  sha256: string;
  size: number;
  builtAt: string;
}

interface CachedManifest {
  manifestPath: string;
  mtimeMs: number;
  manifest: CliBundleManifest;
}

let cachedManifest: CachedManifest | null = null;

function resolveCliBundleDir(): string | null {
  const candidates = [
    process.env.KOVA_CLI_BUNDLE_DIR?.trim(),
    path.resolve(/* turbopackIgnore: true */ process.cwd(), "packages/runtime/dist/bundle"),
    path.resolve(/* turbopackIgnore: true */ process.cwd(), "../../packages/runtime/dist/bundle"),
  ].filter((dir): dir is string => Boolean(dir));

  for (const dir of candidates) {
    const manifestPath = path.join(/* turbopackIgnore: true */ dir, "manifest.json");
    const archivePath = path.join(/* turbopackIgnore: true */ dir, "kova-runtime.tar.gz");
    if (
      existsSync(/* turbopackIgnore: true */ manifestPath) &&
      existsSync(/* turbopackIgnore: true */ archivePath)
    ) {
      return dir;
    }
  }
  return null;
}

/**
 * Reads the built `@kova/runtime` bundle manifest (cached by file mtime for near-zero overhead).
 */
export function readCliBundleManifest(): CliBundleManifest | null {
  const bundleDir = resolveCliBundleDir();
  if (!bundleDir) return null;

  const manifestPath = path.join(/* turbopackIgnore: true */ bundleDir, "manifest.json");
  try {
    const stat = statSync(/* turbopackIgnore: true */ manifestPath);
    if (
      cachedManifest &&
      cachedManifest.manifestPath === manifestPath &&
      cachedManifest.mtimeMs === stat.mtimeMs
    ) {
      return cachedManifest.manifest;
    }

    const raw = readFileSync(/* turbopackIgnore: true */ manifestPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<CliBundleManifest>;
    if (
      typeof parsed.version !== "string" ||
      typeof parsed.buildHash !== "string" ||
      typeof parsed.sha256 !== "string" ||
      typeof parsed.size !== "number"
    ) {
      return null;
    }

    const manifest: CliBundleManifest = {
      version: parsed.version,
      buildHash: parsed.buildHash,
      sha256: parsed.sha256,
      size: parsed.size,
      builtAt: typeof parsed.builtAt === "string" ? parsed.builtAt : new Date().toISOString(),
    };
    cachedManifest = { manifestPath, mtimeMs: stat.mtimeMs, manifest };
    return manifest;
  } catch {
    return null;
  }
}

export function readCliBundleArchive(): {
  manifest: CliBundleManifest;
  archive: Buffer;
} | null {
  const bundleDir = resolveCliBundleDir();
  const manifest = readCliBundleManifest();
  if (!bundleDir || !manifest) return null;

  const archivePath = path.join(/* turbopackIgnore: true */ bundleDir, "kova-runtime.tar.gz");
  try {
    const archive = readFileSync(/* turbopackIgnore: true */ archivePath);
    return { manifest, archive };
  } catch {
    return null;
  }
}

/**
 * Resolves a sanitized public origin (`http(s)://host[:port]`) safe to embed in installer scripts.
 */
export function resolvePublicOrigin(request: Request): string {
  const fallback = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return "http://localhost:3000";
    }
  })();

  const rawHost = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "")
    .split(",")[0]
    ?.trim();
  const rawProto = (request.headers.get("x-forwarded-proto") || "")
    .split(",")[0]
    ?.trim()
    .toLowerCase();

  if (!rawHost || !/^[a-zA-Z0-9._:-]+$/.test(rawHost)) {
    return fallback.replace(/\/+$/, "");
  }

  const proto =
    rawProto === "https" || rawProto === "http"
      ? rawProto
      : fallback.startsWith("https://")
        ? "https"
        : "http";

  try {
    const parsed = new URL(`${proto}://${rawHost}`);
    return parsed.origin.replace(/\/+$/, "");
  } catch {
    return fallback.replace(/\/+$/, "");
  }
}

export function renderUnixInstallScript(origin: string): string {
  const safeOrigin = origin.replace(/\/+$/, "");
  return `#!/usr/bin/env bash
set -euo pipefail

KOVA_SERVER="${safeOrigin}"
KOVA_HOME="\${HOME}/.kova"
KOVA_CLI_DIR="\${KOVA_HOME}/cli"
KOVA_BIN_DIR="\${KOVA_HOME}/bin"

info()  { printf "\\033[1;34m[kova]\\033[0m %s\\n" "$*"; }
ok()    { printf "\\033[1;32m[kova]\\033[0m %s\\n" "$*"; }
err()   { printf "\\033[1;31m[kova]\\033[0m %s\\n" "$*" >&2; }

if ! command -v node >/dev/null 2>&1; then
  err "未检测到 Node.js。请先安装 Node.js >= 20（推荐 Node 24: https://nodejs.org/）后重试。"
  exit 1
fi

NODE_MAJOR="$(node -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)"
if [ "\${NODE_MAJOR}" -lt 20 ]; then
  err "当前 Node.js 版本为 $(node -v)，需要 >= 20.0.0。请升级后重试。"
  exit 1
fi

if ! command -v curl >/dev/null 2>&1; then
  err "未检测到 curl，请先安装 curl。"
  exit 1
fi

TMP_DIR="$(mktemp -d)"
cleanup() { rm -rf "\${TMP_DIR}"; }
trap cleanup EXIT

info "正在从 \${KOVA_SERVER} 获取 Kova CLI 最新版本..."
curl -fsSL "\${KOVA_SERVER}/api/cli/version" -o "\${TMP_DIR}/manifest.json"
curl -fsSL "\${KOVA_SERVER}/api/cli/bundle" -o "\${TMP_DIR}/kova-runtime.tar.gz"

META_LINE="$(node -e '
const fs = require("node:fs");
const crypto = require("node:crypto");
const manifest = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const buf = fs.readFileSync(process.argv[2]);
const actual = crypto.createHash("sha256").update(buf).digest("hex");
if (manifest.sha256 && actual !== manifest.sha256) {
  console.error("SHA-256 校验失败: 期望 " + manifest.sha256 + "，实际 " + actual);
  process.exit(1);
}
console.log(manifest.version + "|" + manifest.buildHash + "|" + actual);
' "\${TMP_DIR}/manifest.json" "\${TMP_DIR}/kova-runtime.tar.gz")"

IFS='|' read -r CLI_VERSION CLI_HASH CLI_SHA256 <<< "\${META_LINE}"

mkdir -p "\${KOVA_HOME}" "\${KOVA_BIN_DIR}"
STAGING_DIR="\${KOVA_HOME}/.cli-staging.$$"
BACKUP_DIR="\${KOVA_HOME}/.cli-prev.$$"
rm -rf "\${STAGING_DIR}" "\${BACKUP_DIR}"
mkdir -p "\${STAGING_DIR}"

tar -xzf "\${TMP_DIR}/kova-runtime.tar.gz" -C "\${STAGING_DIR}"

node -e '
const fs = require("node:fs");
fs.writeFileSync(process.argv[1], JSON.stringify({
  serverUrl: process.argv[2],
  version: process.argv[3],
  buildHash: process.argv[4],
  sha256: process.argv[5],
  updatedAt: new Date().toISOString(),
}, null, 2) + "\\n");
' "\${STAGING_DIR}/install-source.json" "\${KOVA_SERVER}" "\${CLI_VERSION}" "\${CLI_HASH}" "\${CLI_SHA256}"

if [ -d "\${KOVA_CLI_DIR}" ]; then
  mv "\${KOVA_CLI_DIR}" "\${BACKUP_DIR}"
fi
if ! mv "\${STAGING_DIR}" "\${KOVA_CLI_DIR}"; then
  [ -d "\${BACKUP_DIR}" ] && mv "\${BACKUP_DIR}" "\${KOVA_CLI_DIR}" || true
  err "安装目录切换失败"
  exit 1
fi
rm -rf "\${BACKUP_DIR}"

cat > "\${KOVA_BIN_DIR}/kova-runtime" <<'SHIM'
#!/usr/bin/env bash
set -euo pipefail
exec node "$HOME/.kova/cli/packages/runtime/dist/index.js" "$@"
SHIM
chmod +x "\${KOVA_BIN_DIR}/kova-runtime"

LINKED_PATH=""
for CANDIDATE_DIR in "/opt/homebrew/bin" "/usr/local/bin" "\${HOME}/.local/bin"; do
  case ":\${PATH}:" in
    *":\${CANDIDATE_DIR}:"*)
      if [ -d "\${CANDIDATE_DIR}" ] && [ -w "\${CANDIDATE_DIR}" ]; then
        ln -sf "\${KOVA_BIN_DIR}/kova-runtime" "\${CANDIDATE_DIR}/kova-runtime"
        LINKED_PATH="\${CANDIDATE_DIR}/kova-runtime"
        break
      fi
      ;;
  esac
done

add_path_line() {
  local rc_file="$1"
  local line='export PATH="$HOME/.kova/bin:$PATH"'
  if [ -f "\${rc_file}" ] && grep -Fq '.kova/bin' "\${rc_file}"; then
    return
  fi
  if [ -f "\${rc_file}" ] || [ "\${rc_file}" = "\${HOME}/.zshrc" ] || [ "\${rc_file}" = "\${HOME}/.bashrc" ]; then
    printf "\\n# Kova CLI\\n%s\\n" "\${line}" >> "\${rc_file}"
  fi
}

if [ -n "\${ZSH_VERSION:-}" ] || [ "\${SHELL:-}" = "/bin/zsh" ] || [ -f "\${HOME}/.zshrc" ]; then
  add_path_line "\${HOME}/.zshrc"
fi
if [ -f "\${HOME}/.bashrc" ]; then
  add_path_line "\${HOME}/.bashrc"
elif [ -f "\${HOME}/.bash_profile" ]; then
  add_path_line "\${HOME}/.bash_profile"
fi

ok "✓ kova-runtime v\${CLI_VERSION} (\${CLI_HASH}) 安装完成！"
if [ -n "\${LINKED_PATH}" ]; then
  info "命令已就绪（\${LINKED_PATH}），现在可以直接运行第二步启动守护进程。"
else
  case ":\${PATH}:" in
    *":\${KOVA_BIN_DIR}:"*)
      info "命令已就绪，现在可以直接运行第二步启动守护进程。"
      ;;
    *)
      info "请先执行以下命令使 PATH 立即生效（或新开一个终端窗口）："
      printf '  export PATH="$HOME/.kova/bin:$PATH"\n'
      ;;
  esac
fi
`;
}

export function renderWindowsInstallScript(origin: string): string {
  const safeOrigin = origin.replace(/\/+$/, "");
  return `$ErrorActionPreference = "Stop"

$KovaServer = "${safeOrigin}"
$KovaHome = Join-Path $env:USERPROFILE ".kova"
$KovaCliDir = Join-Path $KovaHome "cli"
$KovaBinDir = Join-Path $KovaHome "bin"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "[kova] 未检测到 Node.js。请先安装 Node.js >= 20（https://nodejs.org/）后重试。"
  exit 1
}

$NodeMajor = [int]((node -p "process.versions.node.split('.')[0]").Trim())
if ($NodeMajor -lt 20) {
  Write-Error "[kova] 当前 Node.js 版本过低，需要 >= 20.0.0。请升级后重试。"
  exit 1
}

$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("kova-install-" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TmpDir -Force | Out-Null

try {
  Write-Host "[kova] 正在从 $KovaServer 获取 Kova CLI 最新版本..." -ForegroundColor Cyan
  $Manifest = Invoke-RestMethod -Uri "$KovaServer/api/cli/version"
  $ArchivePath = Join-Path $TmpDir "kova-runtime.tar.gz"
  Invoke-WebRequest -Uri "$KovaServer/api/cli/bundle" -OutFile $ArchivePath

  $ActualSha = (Get-FileHash -Path $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($Manifest.sha256 -and ($ActualSha -ne $Manifest.sha256.ToLowerInvariant())) {
    throw "SHA-256 校验失败: 期望 $($Manifest.sha256)，实际 $ActualSha"
  }

  New-Item -ItemType Directory -Path $KovaHome -Force | Out-Null
  New-Item -ItemType Directory -Path $KovaBinDir -Force | Out-Null

  $StagingDir = Join-Path $KovaHome (".cli-staging-" + $PID)
  $BackupDir = Join-Path $KovaHome (".cli-prev-" + $PID)
  if (Test-Path $StagingDir) { Remove-Item -Recurse -Force $StagingDir }
  if (Test-Path $BackupDir) { Remove-Item -Recurse -Force $BackupDir }
  New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null

  & tar.exe -xzf $ArchivePath -C $StagingDir
  if ($LASTEXITCODE -ne 0) {
    throw "tar.exe 解压失败 (exit $LASTEXITCODE)"
  }

  $SourceMeta = @{
    serverUrl = $KovaServer
    version = $Manifest.version
    buildHash = $Manifest.buildHash
    sha256 = $ActualSha
    updatedAt = (Get-Date).ToUniversalTime().ToString("o")
  } | ConvertTo-Json
  Set-Content -Path (Join-Path $StagingDir "install-source.json") -Value $SourceMeta -Encoding UTF8

  if (Test-Path $KovaCliDir) {
    Move-Item -Path $KovaCliDir -Destination $BackupDir -Force
  }
  try {
    Move-Item -Path $StagingDir -Destination $KovaCliDir -Force
  } catch {
    if ((Test-Path $BackupDir) -and (-not (Test-Path $KovaCliDir))) {
      Move-Item -Path $BackupDir -Destination $KovaCliDir -Force
    }
    throw
  }
  if (Test-Path $BackupDir) {
    Remove-Item -Recurse -Force $BackupDir -ErrorAction SilentlyContinue
  }

  $CmdShim = "@echo off\`r\`nnode \`"%USERPROFILE%\\.kova\\cli\\packages\\runtime\\dist\\index.js\`" %*\`r\`n"
  Set-Content -Path (Join-Path $KovaBinDir "kova-runtime.cmd") -Value $CmdShim -Encoding ASCII

  $PsShim = "& node (Join-Path \`$env:USERPROFILE '.kova\\cli\\packages\\runtime\\dist\\index.js') @args\`r\`n"
  Set-Content -Path (Join-Path $KovaBinDir "kova-runtime.ps1") -Value $PsShim -Encoding UTF8

  $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not $UserPath) { $UserPath = "" }
  $Parts = $UserPath -split ";" | Where-Object { $_ -ne "" }
  if ($Parts -notcontains $KovaBinDir) {
    $NewUserPath = if ($UserPath) { "$UserPath;$KovaBinDir" } else { $KovaBinDir }
    [Environment]::SetEnvironmentVariable("Path", $NewUserPath, "User")
  }
  if (($env:Path -split ";") -notcontains $KovaBinDir) {
    $env:Path = "$KovaBinDir;$env:Path"
  }

  Write-Host "[kova] ✓ kova-runtime v$($Manifest.version) ($($Manifest.buildHash)) 安装完成！现在可以直接运行第二步启动守护进程。" -ForegroundColor Green
} finally {
  Remove-Item -Recurse -Force $TmpDir -ErrorAction SilentlyContinue
}
`;
}
