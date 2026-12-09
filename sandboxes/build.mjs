#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import path from "node:path";

try {
  await import("dotenv/config");
} catch {
  // Optional: works even when invoked without dotenv installed
}

const DEFAULT_DOCKERFILE = "sandboxes/pi/Dockerfile";
const DEFAULT_IMAGE_TAG = "kova-sandbox-template:latest";
const DEFAULT_PODMAN_IMAGE_TAG = `localhost/${DEFAULT_IMAGE_TAG}`;

function printUsage() {
  console.log(`Usage: pnpm run sandbox:build [-- [options]]

Automatically selects an available OCI container CLI (docker or podman)
and builds the Kova Cloud Harness sandbox image.

Options:
  --engine, --bin <cmd>   Container CLI binary to use (e.g. docker, podman)
  -t, --tag <image>       Target image tag (default: ${DEFAULT_IMAGE_TAG})
  -f, --file <path>       Dockerfile path (default: ${DEFAULT_DOCKERFILE})
  -h, --help              Show this help message

Any additional flags (such as --no-cache or --platform linux/amd64) are
forwarded directly to "<engine> build".

Environment variables:
  KOVA_CONTAINER_BIN      Explicit container CLI binary (alias: KOVA_PODMAN_BIN)
  KOVA_CONTAINER_IMAGE    Default image tag (alias: KOVA_PODMAN_IMAGE)
  KOVA_SANDBOX_DRIVER     Preferred engine hint when auto-detecting (docker | podman)
`);
}

function parseArgs(argv) {
  let engine = "";
  let tag = "";
  let dockerfile = DEFAULT_DOCKERFILE;
  const extraArgs = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      printUsage();
      process.exit(0);
    }
    if (arg === "--engine" || arg === "--bin") {
      const next = argv[i + 1];
      if (!next) {
        console.error(`[kova-sandbox] Missing value for ${arg}`);
        process.exit(1);
      }
      engine = next.trim();
      i += 1;
      continue;
    }
    if (arg.startsWith("--engine=") || arg.startsWith("--bin=")) {
      engine = arg.slice(arg.indexOf("=") + 1).trim();
      continue;
    }
    if (arg === "-t" || arg === "--tag") {
      const next = argv[i + 1];
      if (!next) {
        console.error(`[kova-sandbox] Missing value for ${arg}`);
        process.exit(1);
      }
      tag = next.trim();
      i += 1;
      continue;
    }
    if (arg.startsWith("--tag=")) {
      tag = arg.slice("--tag=".length).trim();
      continue;
    }
    if (arg === "-f" || arg === "--file") {
      const next = argv[i + 1];
      if (!next) {
        console.error(`[kova-sandbox] Missing value for ${arg}`);
        process.exit(1);
      }
      dockerfile = next.trim();
      i += 1;
      continue;
    }
    if (arg.startsWith("--file=")) {
      dockerfile = arg.slice("--file=".length).trim();
      continue;
    }
    extraArgs.push(arg);
  }

  return { engine, tag, dockerfile, extraArgs };
}

function probeCommand(bin, args, timeoutMs = 5_000) {
  const result = spawnSync(bin, args, {
    stdio: "ignore",
    timeout: timeoutMs,
  });
  return !result.error && result.status === 0;
}

function isDockerBinary(bin) {
  const base = path.basename(bin).toLowerCase();
  return base === "docker" || base === "docker.exe";
}

function resolveContainerBinary(explicitEngine) {
  const configured =
    explicitEngine ||
    process.env.KOVA_CONTAINER_BIN?.trim() ||
    process.env.KOVA_PODMAN_BIN?.trim() ||
    process.env.CONTAINER_BIN?.trim() ||
    "";

  if (configured) {
    if (!probeCommand(configured, ["--version"])) {
      console.error(
        `[kova-sandbox] Container CLI "${configured}" is not executable. Please install Docker or Podman, or check KOVA_CONTAINER_BIN.`
      );
      process.exit(1);
    }
    return configured;
  }

  const driverHint = process.env.KOVA_SANDBOX_DRIVER?.trim().toLowerCase();
  const candidates = driverHint === "podman" ? ["podman", "docker"] : ["docker", "podman"];

  const installed = candidates.filter((bin) => probeCommand(bin, ["--version"]));
  if (installed.length === 0) {
    console.error(
      "[kova-sandbox] Neither `docker` nor `podman` was found in PATH.\n" +
        "Please install Docker (or Podman) first, or pass --engine <path> / set KOVA_CONTAINER_BIN."
    );
    process.exit(1);
  }

  // Prefer an engine whose daemon / machine is already running
  for (const bin of installed) {
    if (probeCommand(bin, ["info"], 6_000)) {
      return bin;
    }
  }

  return installed[0];
}

function resolveImageTag(explicitTag, bin) {
  if (explicitTag) {
    return explicitTag;
  }

  const fromEnv =
    process.env.KOVA_CONTAINER_IMAGE?.trim() || process.env.KOVA_PODMAN_IMAGE?.trim() || "";

  if (fromEnv) {
    if (isDockerBinary(bin) && fromEnv === DEFAULT_PODMAN_IMAGE_TAG) {
      return DEFAULT_IMAGE_TAG;
    }
    return fromEnv;
  }

  return DEFAULT_IMAGE_TAG;
}

const { engine, tag, dockerfile, extraArgs } = parseArgs(process.argv.slice(2));
const bin = resolveContainerBinary(engine);
const resolvedTag = resolveImageTag(tag, bin);
const buildArgs = ["build", "-f", dockerfile, "-t", resolvedTag, ...extraArgs, "."];

console.log(`[kova-sandbox] Using ${bin}: ${bin} ${buildArgs.join(" ")}`);

const result = spawnSync(bin, buildArgs, {
  stdio: "inherit",
});

if (result.error) {
  console.error(`[kova-sandbox] Failed to run "${bin}":`, result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
