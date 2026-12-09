# Kova 阶段规划（Roadmap）

> 更新日期：2026-12-07  
> **当前总目标**：打造 **3~10 人团队小规模内测版**，实现真实日常协作与生产部署上线。  
> **当前进度**：**M1、M2、M3 及全仓架构重构均已完成并验证**，下一步进入 **M4（KVM + CubeSandbox + RustFS 生产上线）**。

---

## 推进总览

```text
[DONE] M1: Agent 真干活  ──▶  [DONE] M2: 文件与产物闭环  ──▶  [DONE] M3: 多人账号与隔离  ──▶  [NEXT] M4: KVM 生产上线  ──▶  V2: 多 Agent 演进
(Context+MCP+模型同步)        (上传+预签名+预览+产物)        (登录+邀请+隔离+重构)          (CubeSandbox+RustFS)          (多角色并发+Eval)
```

---

## 里程碑清单

### M1 · Agent 核心能力闭环 — ✅ 已完成

- [x] **MCP 工具链打通**（`packages/tools` + `packages/runtime` + 控制面 `/api/internal/tools/*`）
  - 12 个内置工具（工作区概览、群聊读写、任务 CRUD/评论、工作区文件与附件读取），支持 `KOVA_ENABLED_CONNECTORS` 开关控制。
  - `kova-runtime` 启动 `pi` / `codex` / `claude` 时自动挂载 `kova-mcp`（已在宿主机与云端沙箱容器内验证 `12 tools connected`）。
- [x] **Context Engine V1**（`packages/context-engine`）
  - 落地 P0–P3 优先级编译、Token 预算裁剪、群聊未读人类讨论窗口与工具使用指引。
- [x] **模型配置混合同步**
  - 网页「设置 → 模型服务商」增删改时自动同步至 `users/{userId}/.pi-agent/`（S3 + Docker / Podman 本地卷双写）。
  - 派发 `agent_runs` 透传 `--provider / --model / --thinking / --append-system-prompt`，支持按轮切换模型与思考强度。

---

### M2 · 文件上传、S3 存储与产物闭环 — ✅ 已完成

- [x] **文件元数据与上传链路**（`packages/storage` + `apps/web/src/server/domains/files`）
  - PostgreSQL 新增 `workspace_files` 表及消息 `attachments` 字段；实现 AWS SigV4 S3 预签名 PUT/GET（RustFS `:9000` 实测通过）与小文件直传。
  - 统一落盘 `workspaces/{workspaceId}/{uploads,artifacts}/`，沙箱内通过 `/kova/workspace/` 直接访问。
- [x] **前端上传、预览、工作区文件库与产物回传**
  - 群聊、Kova 直连会话、任务会话统一支持拖拽、粘贴截图与选文件上传，消息流支持图片与文本内联预览弹窗。
  - 新增独立「工作区文件」标签页与实时 `file_added` / `file_deleted` 同步；Agent 写入产物自动登记并随回复消息回传。

---

### M3 · 多用户账号体系、团队协作稳态与架构重构 — ✅ 已完成

- [x] **内置账号与工作区邀请**
  - 实现邮箱 + 密码注册/登录（`scrypt` + HttpOnly `kova_session` Cookie）、首位注册用户自动接管已有工作区、管理员邀请链接（生成/预览/加入/吊销），预留 `oauth_accounts` 表与登录页 OAuth 占位。
  - 全链路 API、SSE 事件流、Kova Super Agent 个人会话与云端 Harness 沙箱切换为真实 `{ workspaceId, userId }` 隔离（已通过 8 项多用户 HTTP E2E 隔离实测）。
- [x] **单 Agent 多人协作稳态**
  - 群聊消息非阻塞落库广播 + Redis 跟进队列自动续跑（AI 忙碌时不丢消息、不报 `409`）；后台 30s 巡检自动自愈超时/离线僵死 Run。
- [x] **全仓架构重构**
  - 彻底清理 `src/lib/` 服务端残留并收口至 `server/infra/`，拆净 `runtime-repo.ts` 与 `workbench-repo.ts`，拆分 2,880 行 `workbench-store.ts` 为 5 个切片，归位 `features/*` 目录并拆解 4 个超千行 UI 组件（详见 [REFACTORING.md](./REFACTORING.md)）。

---

### M4 · 生产部署上线（KVM + CubeSandbox + RustFS）— 🔜 下一阶段

**目标**：在带 KVM 的 Linux `x86_64` 服务器完成生产级部署，开启 3~10 人团队日常内测。

- **基础设施与镜像模板**（`sandboxes/` + `deploy/`）
  - 生产编排 PostgreSQL、Redis、RustFS，配置 `cube-volume-s3` 挂载插件与 CubeSandbox 集群。
  - 将 `sandboxes/pi/Dockerfile` 构建为 CubeSandbox 生产 Template，切换 `KOVA_SANDBOX_DRIVER=cubesandbox`。
- **线上运行保障**
  - 配置 HTTPS / 域名、自动数据库备份、沙箱资源配额与 Idle Reaper 回收告警、健康检查接口（`/api/health`）与结构化日志。

**验收标准**：团队成员通过域名直接登录使用；发消息秒级唤醒 CubeSandbox MicroVM，空闲超时自动回收且会话与文件零丢失。

---

## 明确延后至 V2（内测期间不做，防范围蔓延）

- **Git-first 云端沙箱与本地桥接代码互通（已定方案，暂缓实施）**：
  - **协作流**：代码项目以 Git 仓库为唯一真相源（支持 `repoUrl + branch`），云端沙箱与本地桥接 `@kova/runtime`（Codex / Claude / Pi）通过任务分支（如 `kova/<task-code>`）无缝接力；禁止 AI 直推 `main` 主干。
  - **账号策略（方案 A 为主 + 预留方案 B 覆盖）**：
    - **方案 A（工作区默认）**：工作区配置受限的「Kova Bot」仓库级 Token（AES-256-GCM 加密存 PG），提交时自动区分 `Author`（当前真实登录用户）与 `Committer`（Kova Bot），全员零配置即用；
    - **方案 B（个人覆盖预留）**：支持成员按人绑定个人 Git Token（或后续由 GitHub OAuth 自动获取），优先注入对应用户的隔离沙箱（`/kova/user/` 或 `GIT_ASKPASS`），未绑定则回退工作区 Bot；明文 Token 严禁写入共享目录 `.git/config`；
    - **本地桥接节点**：直接复用用户本机既有 Git 凭据，无需重复配置。
- **自定义多角色 Agent 与群聊多 Agent 并发**：支持工作区自定义角色 Agent，群聊按 `room:{roomId}:agent:{agentId}` 并行/排队执行。
- **Context Inspector 调试面板与上下文 Eval 套件**：可视化查看每轮上下文块与 Token 分布、自动化质量评测。
- **第三方 OAuth 登录**：接入 GitHub / 钉钉 / 飞书等外部身份源（数据库表与登录页扩展位已就绪）。
- **多形态专用沙箱预设**：如浏览器自动化（Playwright）或数据分析专用镜像（`sandboxes/presets/*`）。
