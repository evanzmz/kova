# Kova Cloud Harness Sandbox Images

本目录集中管理所有云端 Harness 沙箱容器镜像与 MicroVM 模板定义（供 **Docker / Podman** 容器驱动与生产 **CubeSandbox** MicroVM 驱动共用）。

## 目录说明

- `pi/`：默认云端 Harness 镜像（Node 22 + Git / Python / ripgrep + `@earendil-works/pi-coding-agent` + `@kova/runtime` + `@kova/tools` MCP Server）。
- 未来可按需扩展 `presets/browser/`、`presets/python-data/` 等专用镜像。

## 构建镜像（从仓库根目录执行）

`pnpm run sandbox:build` 会自动探测本机可用的 `docker` 或 `podman` CLI（也可通过 `KOVA_CONTAINER_BIN` 环境变量或 `--engine` 参数显式指定）：

```bash
pnpm run cli:build
pnpm run sandbox:build

# 如需显式指定容器引擎或透传构建参数：
pnpm run sandbox:build -- --engine docker
pnpm run sandbox:build -- --engine podman --no-cache
```

## 挂载卷规范

- `/kova/user`：用户私有卷（`sessions / files / agents / skills / .pi-agent`）
- `/kova/workspace`：工作区共享卷（`sessions / files / uploads / artifacts / agents / skills`）
- `/work`：当前沙箱临时工作目录
