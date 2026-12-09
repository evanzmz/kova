# Kova Cloud Harness Sandbox Image (Docker / Podman container & CubeSandbox MicroVM template)
# Build from monorepo root after `pnpm run cli:build`:
#   pnpm run sandbox:build
FROM node:22-bookworm-slim

RUN apt-get -o Acquire::Check-Valid-Until=false -o Acquire::Check-Date=false update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    git \
    jq \
    procps \
    python3 \
    python3-pip \
    ripgrep \
  && rm -rf /var/lib/apt/lists/*

# Install Pi Coding CLI so `kova-runtime` inside the sandbox discovers `pi` automatically
RUN npm install -g @earendil-works/pi-coding-agent

# Install compiled `@kova/runtime` bridge CLI (`pnpm run cli:build` before building image)
WORKDIR /opt/kova-runtime
COPY packages/runtime/package.json ./package.json
COPY packages/runtime/dist ./dist
COPY packages/protocol/package.json ./node_modules/@kova/protocol/package.json
COPY packages/protocol/dist ./node_modules/@kova/protocol/dist
RUN chmod +x ./dist/index.js && ln -sf /opt/kova-runtime/dist/index.js /usr/local/bin/kova-runtime

# Install compiled `@kova/tools` (Native Pi Extension `/opt/kova-tools/dist/pi-extension.js` + hooks + CLI compat)
WORKDIR /opt/kova-tools
COPY packages/tools/package.json ./package.json
COPY packages/tools/dist ./dist
RUN chmod +x ./dist/mcp-server.js && ln -sf /opt/kova-tools/dist/mcp-server.js /usr/local/bin/kova-mcp

COPY sandboxes/pi/entrypoint.sh /usr/local/bin/kova-entrypoint.sh
RUN chmod +x /usr/local/bin/kova-entrypoint.sh

RUN mkdir -p /kova/user /kova/workspace /work
WORKDIR /work

ENTRYPOINT ["/usr/local/bin/kova-entrypoint.sh"]
CMD ["sleep", "infinity"]
