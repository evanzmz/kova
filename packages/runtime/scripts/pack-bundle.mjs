#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../../..");
const packagesDir = path.join(repoRoot, "packages");
const runtimePkgDir = path.join(packagesDir, "runtime");
const protocolPkgDir = path.join(packagesDir, "protocol");
const toolsPkgDir = path.join(packagesDir, "tools");

const bundleOutDir = path.join(runtimePkgDir, "dist", "bundle");
const archivePath = path.join(bundleOutDir, "kova-runtime.tar.gz");
const manifestPath = path.join(bundleOutDir, "manifest.json");

function assertBuilt(dir, label) {
  const distDir = path.join(dir, "dist");
  if (!existsSync(distDir)) {
    console.error(`[pack-cli] Missing ${label} build output at ${distDir}. Run tsc first.`);
    process.exit(1);
  }
}

function collectFilesSorted(rootDir, currentDir = rootDir) {
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const files = [];
  for (const entry of entries) {
    const abs = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesSorted(rootDir, abs));
    } else if (entry.isFile()) {
      files.push(path.relative(rootDir, abs));
    }
  }
  return files;
}

function computeDirectoryHash(rootDir) {
  const hash = createHash("sha256");
  const relFiles = collectFilesSorted(rootDir);
  for (const rel of relFiles) {
    const normalized = rel.split(path.sep).join("/");
    hash.update(normalized);
    hash.update("\0");
    hash.update(readFileSync(path.join(rootDir, rel)));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}

function copyDistExcludingBundle(srcDist, dstDist) {
  cpSync(srcDist, dstDist, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(srcDist, src);
      if (!rel) return true;
      const top = rel.split(path.sep)[0];
      return top !== "bundle" && top !== ".bundle-staging";
    },
  });
}

function copyProtocolInto(targetNodeModules) {
  const dst = path.join(targetNodeModules, "@kova", "protocol");
  mkdirSync(dst, { recursive: true });
  cpSync(path.join(protocolPkgDir, "package.json"), path.join(dst, "package.json"));
  cpSync(path.join(protocolPkgDir, "dist"), path.join(dst, "dist"), { recursive: true });
}

assertBuilt(protocolPkgDir, "@kova/protocol");
assertBuilt(toolsPkgDir, "@kova/tools");
assertBuilt(runtimePkgDir, "@kova/runtime");

const runtimePkg = JSON.parse(readFileSync(path.join(runtimePkgDir, "package.json"), "utf8"));
const version = typeof runtimePkg.version === "string" ? runtimePkg.version : "0.0.0";

const stagingDir = mkdtempSync(path.join(os.tmpdir(), "kova-cli-pack-"));
mkdirSync(bundleOutDir, { recursive: true });

try {
  // Stage packages/runtime
  const stagedRuntimeDir = path.join(stagingDir, "packages", "runtime");
  mkdirSync(stagedRuntimeDir, { recursive: true });
  cpSync(path.join(runtimePkgDir, "package.json"), path.join(stagedRuntimeDir, "package.json"));
  copyDistExcludingBundle(path.join(runtimePkgDir, "dist"), path.join(stagedRuntimeDir, "dist"));
  copyProtocolInto(path.join(stagedRuntimeDir, "node_modules"));

  // Stage packages/tools (for kova-mcp & native Pi Extension)
  const stagedToolsDir = path.join(stagingDir, "packages", "tools");
  mkdirSync(stagedToolsDir, { recursive: true });
  cpSync(path.join(toolsPkgDir, "package.json"), path.join(stagedToolsDir, "package.json"));
  cpSync(path.join(toolsPkgDir, "dist"), path.join(stagedToolsDir, "dist"), { recursive: true });
  copyProtocolInto(path.join(stagedToolsDir, "node_modules"));

  // Compute deterministic content hash across all staged code BEFORE writing metadata
  const buildHash = computeDirectoryHash(stagingDir);
  const builtAt = new Date().toISOString();

  writeFileSync(
    path.join(stagingDir, "bundle-meta.json"),
    `${JSON.stringify({ version, buildHash, builtAt }, null, 2)}\n`,
    "utf8"
  );

  rmSync(archivePath, { force: true });
  const tarRes = spawnSync("tar", ["-czf", archivePath, "-C", stagingDir, "."], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    stdio: "inherit",
  });

  if (tarRes.error || tarRes.status !== 0) {
    console.error("[pack-cli] Failed to pack kova-runtime.tar.gz");
    process.exit(tarRes.status ?? 1);
  }

  const archiveBytes = readFileSync(archivePath);
  const sha256 = createHash("sha256").update(archiveBytes).digest("hex");
  const size = statSync(archivePath).size;

  const manifest = {
    version,
    buildHash,
    sha256,
    size,
    builtAt,
  };

  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(
    `[pack-cli] Packed @kova/runtime v${version} (${buildHash}, ${(size / 1024).toFixed(1)} KB) -> ${path.relative(repoRoot, archivePath)}`
  );
} finally {
  rmSync(stagingDir, { recursive: true, force: true });
}
