# Kova Cloud Harness Sandbox Images

本目录集中管理所有云端 Harness 沙箱容器镜像与 MicroVM 模板定义（供本机 **Podman** 开发驱动与生产 **CubeSandbox** 驱动共用）。

## 目录说明

- `pi/`：默认云端 Harness 镜像（Node 22 + Git / Python / ripgrep + `@earendil-works/pi-coding-agent` + `@kova/runtime` + `@kova/tools` MCP Server）。
- 未来可按需扩展 `presets/browser/`、`presets/python-data/` 等专用镜像。

## 构建镜像（从仓库根目录执行）

```bash
pnpm run cli:build
pnpm run sandbox:build
```

## 挂载卷规范

- `/kova/user`：用户私有卷（`sessions / files / agents / skills / .pi-agent`）
- `/kova/workspace`：工作区共享卷（`sessions / files / uploads / artifacts / agents / skills`）
- `/work`：当前沙箱临时工作目录
