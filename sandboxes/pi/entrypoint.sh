#!/usr/bin/env bash
set -euo pipefail

mkdir -p \
  /kova/user/.pi-agent \
  "${PI_CODING_AGENT_DIR:-/kova/user/.pi-agent}" \
  /kova/user/sessions \
  /kova/user/files \
  /kova/user/agents \
  /kova/user/skills \
  /kova/workspace/sessions \
  /kova/workspace/files \
  /kova/workspace/uploads \
  /kova/workspace/artifacts \
  /kova/workspace/rooms \
  /kova/workspace/tasks \
  /kova/workspace/agents \
  /kova/workspace/skills \
  /work

if [[ -n "${KOVA_SERVER_URL:-}" && -n "${KOVA_RUNTIME_TOKEN:-}" ]]; then
  echo "[kova-sandbox] Starting kova-runtime reverse bridge -> ${KOVA_SERVER_URL}"
  ARGS=(
    connect
    --server "${KOVA_SERVER_URL}"
    --token "${KOVA_RUNTIME_TOKEN}"
    --kind "cloud-sandbox"
    --cwd "${KOVA_RUNTIME_CWD:-/work}"
  )
  if [[ -n "${KOVA_MACHINE_ID:-}" ]]; then
    ARGS+=(--machine-id "${KOVA_MACHINE_ID}")
  fi
  if [[ -n "${KOVA_RUNTIME_NAME:-}" ]]; then
    ARGS+=(--name "${KOVA_RUNTIME_NAME}")
  fi
  if [[ -n "${KOVA_SANDBOX_ID:-}" ]]; then
    ARGS+=(--sandbox-id "${KOVA_SANDBOX_ID}")
  fi
  exec kova-runtime "${ARGS[@]}"
fi

exec "$@"
