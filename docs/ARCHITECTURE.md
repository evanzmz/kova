# Kova 系统架构与现状文档

> 最后更新：2026-12-07  
> 本文档记录 Kova 的立项背景、核心业务模型、分层技术架构、关键运行机制、已完成能力清单（M1–M3 及架构重构后基准）以及后续 M4/V2 演进方向。

---

## 1. 项目背景与架构原则

### 1.1 我们要解决什么问题

Kova 是一个以通用 **Super Agent** 为核心的多端实时 AI 协作工作台：日常任务由 **Kova Super Agent** 独立闭环搞定，复杂场景下由其主动调度本地 AI CLI 与自定义专业 Agent 协同作战，把「群聊协作 → 任务拆解与看板追踪 → 专属任务执行会话 → Kova Super Agent 直连执行 → 文件与产物管理 → 本地 / 云端代码与工具执行」融在一个统一工作台中。

### 1.2 核心架构原则

Kova 坚持 **「轻控制面 + 统一桥接 + 隔离 Harness 沙箱 + 挂载卷持久化」** 架构：

- **Next.js 控制面彻底去 SDK 化**：控制面只承担 Web 前端、账号与工作区鉴权、业务数据持久化、上下文编译、任务编排与实时推送，不在宿主机进程内执行任何 Agent 循环或宿主机命令。
- **所有执行统一通过 `@kova/runtime` 桥接进入 Harness 沙箱**：无论是云端隔离沙箱（Docker / Podman 容器或 CubeSandbox MicroVM）还是用户本机 CLI（Codex / Claude Code / Pi），均走同一套反向出站桥接协议与规范事件流，并自动挂载 `@kova/tools`（`kova-mcp`）。
- **按需弹起、活跃常驻、空闲释放**：登录零算力占用；发消息时按 `(workspaceId, userId)` 拉起专属隔离沙箱；活跃期间热复用；空闲超时自动释放计算实例，数据全部保留在挂载卷与 RustFS S3 中。
- **工作区共享与个人私有严格分层**：
  - **工作区共享**：群聊与消息、任务看板与任务会话、工作区文件/上传/产物、模型服务商、本地桥接节点；
  - **按人隔离 `(workspaceId, userId)`**：Kova Super Agent 个人直连会话历史、个人云端 Harness 沙箱容器、`users/{userId}` 挂载卷（含 `.pi-agent` 模型配置与原生会话 `.jsonl`）。

---

## 2. 核心业务模型

Kova 的业务围绕 **Workspace（工作区）** 展开，涵盖 8 个核心业务域（PostgreSQL 共 25 张表）：

| 业务域                                           | 职责说明                                                                                                                                                   | 核心数据表                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **账号、会话与邀请（Auth）**                     | 邮箱 + 密码注册/登录（Node `scrypt` + HttpOnly `kova_session` Cookie）、工作区成员角色（`owner` / `admin` / `member`）、管理员邀请链接与吊销、OAuth 扩展位 | `users`, `auth_sessions`, `oauth_accounts`, `workspace_members`, `workspace_invites`                                             |
| **工作区（Workspaces）**                         | 顶层租户与协作边界，维护任务编号计数器与成员列表                                                                                                           | `workspaces`, `agents`                                                                                                           |
| **群聊（Rooms）**                                | 多人 + AI 同群实时协作，支持 `@` 提及、自动回复开关、非阻塞消息落库与 Redis 跟进队列自动续跑                                                               | `rooms`, `room_messages`                                                                                                         |
| **任务看板与执行会话（Tasks）**                  | 类 Linear 5 列看板 + 拖拽排序表格，支持活动流、评论、交付物资产，以及在任务下发起多条专属执行会话并切换本地/云端运行时                                     | `tasks`, `task_activities`, `task_comments`, `task_assets`, `task_sessions`, `task_session_messages`                             |
| **Kova Super Agent 直连空间**                    | 每位成员在各工作区独享的全能通用 AI 入口，具备工作区全局上下文感知与工具执行能力，必要时联动多 Agent 协同攻坚                                              | `secretary_messages`（按 `(workspace_id, user_id)` 隔离）                                                                        |
| **工作区文件与产物（Files）**                    | 小文件直传、大文件 S3 预签名 PUT/GET、内联图片与文本预览、Agent 产出文件自动入库并回传消息卡片                                                             | `workspace_files`                                                                                                                |
| **云端沙箱与本地运行时（Runtimes & Sandboxes）** | 面向用户统一呈现「个人云端 Harness」与「本机桥接 CLI」，包含 Token 凭证、心跳、队列认领、空闲回收与僵死 Run 自愈                                           | `runtime_tokens`, `runtime_machines`, `agent_runtimes`, `agent_runs`, `sandbox_volumes`, `sandbox_instances`, `harness_sessions` |
| **模型服务商（Providers）**                      | 集中管理 DeepSeek / OpenAI / Anthropic / Google / OpenRouter / 自定义兼容端点，API Key AES-256-GCM 加密落库并自动同步至租户 `.pi-agent/` 卷                | `model_providers`                                                                                                                |

---

## 3. 系统分层与 Monorepo 结构

### 3.1 包依赖 DAG 与统一执行管线

```text
                       @kova/protocol (零依赖纯契约)
                        ▲     ▲     ▲     ▲     ▲
        +---------------+     |     |     |     +---------------+
        |                     |     |     |                     |
  @kova/storage   @kova/context-engine  |               @kova/tools
        ▲                     ▲           |           (12 内置工具 + custom + MCP)
        |                     |           |                     ▲
  @kova/sandbox              |           |               @kova/runtime
 (Docker/Podman/Cube)         |           |              (桥接 CLI + drivers)
        ▲                     ▲           ▲
        +---------------------+-----------+
                              |
                   apps/web (@kova/web · Next.js 16)
```

### 3.2 重构后的清晰目录映射

```text
kova/
├── apps/web/src/
│   ├── app/                          # App Router 页面 (/ /login /invite/[code]) 与薄 API 路由
│   │   └── api/                      # 仅参数校验、鉴权、调 server/domains/*、格式化响应
│   ├── features/                     # 前端按业务域组织的视图模块
│   │   ├── auth/                     # 登录/注册屏与 OAuth 预留位
│   │   ├── shell/                    # 工作台外壳、侧边栏导航与浏览器风格标签栏
│   │   ├── chat/                     # 多人群聊面板（按登录人区分左右气泡、非阻塞输入）
│   │   ├── secretary/                # Kova Super Agent 专属直连会话面板
│   │   ├── tasks/                    # 任务看板（看板/表格/新建弹窗）+ 详情（侧栏/资产弹窗）+ 任务会话
│   │   ├── runtimes/                 # 云端 Harness 生命周期与本机桥接节点面板
│   │   ├── files/                    # 工作区文件库、附件卡片与预览弹窗
│   │   ├── prompt-bar/               # 统一输入栏（附件上传 Hook + 工具栏 + 斜杠命令）
│   │   └── settings/                 # 设置总页（模型服务商 / 运行时 / 连接器 / 成员与邀请）
│   ├── components/
│   │   ├── ui/                       # coss UI 无业务原语
│   │   ├── chat/                     # @coss/chat 对话原语
│   │   └── shared/                   # 跨功能共享展示组件（ProductBrandIcon 等）
│   ├── stores/
│   │   ├── workbench-store.ts        # 聚合导出入口
│   │   └── workbench/                # Zustand 分片状态管理
│   │       ├── types.ts              # 统一状态与动作契约
│   │       ├── sse-client.ts         # 共享 SSE 流消费与 AbortController 注册表
│   │       ├── index.ts              # Store 组合与 persist 配置
│   │       └── slices/               # infra / navigation / tasks / chat / realtime 5 个切片
│   ├── lib/                          # 纯前端/通用工具（utils / file-upload / time-utils / composer-*）
│   ├── types/                        # 前端工作台与实时事件类型（workbench.ts / realtime.ts）
│   ├── db/                           # Drizzle ORM 连接与 25 表 Schema
│   └── server/
│       ├── infra/                    # 服务端基础设施（redis / realtime / sse / daemon-auth / crypto）
│       ├── agent/                    # 统一调度层（runAgent / local-bridge / sessions-repo / events）
│       └── domains/                  # 业务域层（auth / workspaces / rooms / tasks / secretary /
│                                     #   files / providers / runtimes / sandboxes / commands / tools / workbench）
├── packages/
│   ├── protocol/                     # @kova/protocol       — 零依赖协议、事件、Auth/File/Provider 契约
│   ├── context-engine/               # @kova/context-engine — P0–P3 优先级上下文编译与 Token 预算裁剪
│   ├── storage/                      # @kova/storage        — S3Storage（含 SigV4 预签名）+ LocalFsStorage + 租户路径隔离
│   ├── sandbox/                      # @kova/sandbox        — Docker / Podman 容器与 CubeSandbox 生命周期驱动
│   ├── tools/                        # @kova/tools          — 12 个内置工具 + custom 扩展 + kova-mcp Server
│   └── runtime/                      # @kova/runtime        — 零依赖反向桥接 CLI（Pi / Codex / Claude 驱动）
├── sandboxes/pi/                     # 云端 Harness 镜像（Dockerfile + entrypoint.sh）
├── deploy/local/                     # RustFS Compose 与 S3 卷配置示例
└── docs/                             # ARCHITECTURE.md / ROADMAP.md / REFACTORING.md
```

### 3.3 严格分层边界

1. **`app/api/**`**：薄传输层，严禁直接 import `@/db`，只做参数校验、`requireAuthUser` / `requireWorkspaceMember` / `authenticateDaemonRequest` 鉴权、调用 `server/domains/*` 并输出响应。
2. **`server/domains/*`**：领域仓储与业务服务层，按 `repo.ts` + `service.ts` 拆分（`runtimes/` 进一步拆为 `tokens-repo.ts`、`machines-repo.ts`、`runs-repo.ts`）。
3. **`server/infra/*`**：承载所有服务端基础设施（Redis、Pub/Sub、SSE、加密、Daemon Bearer 校验），**彻底与 `src/lib/`（纯前端/通用工具）解耦**。
4. **`packages/*`**：所有子包保持零 Next.js、零 Drizzle DB 依赖；`@kova/protocol` 保持零第三方运行时依赖。

---

## 4. 关键核心机制

### 4.1 端到端对话执行与多人群聊非阻塞管线

1. 用户在群聊 / Kova 直连会话 / 任务会话提交消息（可附带已上传的 `attachmentFileIds`）与本轮模型/思考强度/连接器覆盖项。
2. **多人群聊非阻塞机制**：群聊服务始终先落库人类消息并实时广播 `room_message_added`；若当前房间 AI 锁已被占用，不会返回 `409`，而是写入 Redis 跟进队列 `kova:room-queue:{roomId}` 并返回 `queued_followup`，待当前 Run 完成后由 `/api/daemon/runs/[runId]/complete` 自动触发 `dispatchQueuedRoomFollowUp` 合并续跑。
3. `runAgent()` 路由至目标执行端：
   - **云端 Harness**：按 `(workspaceId, userId)` 调用 `ensureTenantCloudSandbox()`（热沙箱直用；冷启动先同步工作区模型配置到 `users/{userId}/.pi-agent/` 再拉起容器/MicroVM），查/建 PG `harness_sessions` 指针后入队 `agent_runs`。
   - **本地桥接节点**：校验在线心跳后直接入队 `agent_runs` 并通过 Redis 唤醒对应机器。
4. `@kova/runtime` 原子认领任务，动态挂载 `kova-mcp`（受 `KOVA_ENABLED_CONNECTORS` 控制）并透传 `--provider / --model / --thinking / --append-system-prompt`，实时批处理上报文本 Delta、工具轨迹及沙箱生成产物。
5. 控制面收到产物事件后自动登记进 `workspace_files` 与 `task_assets`，在 Run 完成时随回复消息卡片回传附件，释放锁并广播 `*_stream_end`。
6. **异常自愈**：每 30 秒后台巡检同时执行 `reapIdleCloudSandboxes()`（默认 15 分钟空闲销毁）与 `reapStaleAgentRuns()`（超 5 分钟或节点失联超 90 秒自动解锁并通知前端恢复）。

### 4.2 存储、上传与租户隔离模型

| 存储引擎                 | 承载内容                                                                                                                                 | 隔离边界                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **PostgreSQL**           | 25 张关系表：账号/会话/邀请、群聊与任务、加密模型密钥、文件元数据、`harness_sessions` 轻量指针                                           | 所有查询按授权 `workspaceIds` 与 `userId` 过滤                    |
| **Redis**                | 全局 SSE 总线 `kova:events`、执行锁 `kova:run-lock:*`、活跃快照、心跳 `kova:runtime:hb:*`、Daemon 通道、群聊跟进队列 `kova:room-queue:*` | `/api/events` 按用户工作区集合与 `event.userId` 实时过滤          |
| **RustFS (S3) + 挂载卷** | `users/{userId}/{sessions,files,agents,skills,.pi-agent}` 与 `workspaces/{workspaceId}/{sessions,files,uploads,artifacts,agents,skills}` | 严格路径防穿越校验；Docker / Podman + S3 模式下自动镜像写入本地卷 |

---

## 5. 已完成能力清单（M1–M3 + 架构重构）

- [x] **M1 · Agent 核心能力闭环**：`kova-mcp` 12 个工作区/文件工具 + 7 个控制面内部受控工具 API + 自动挂载进 Pi/Codex/Claude；Context Engine V1（P0–P3 优先级、Token 预算裁剪与群聊未读窗口）；网页模型服务商动态同步至 `/kova/user/.pi-agent/` 并支持按轮透传 `--provider / --model / --thinking`。
- [x] **M2 · 文件上传、S3 预签名与产物闭环**：AWS SigV4 预签名 PUT/GET（RustFS 实测通过）、`workspace_files` 表与消息附件绑定、拖拽/粘贴上传与图片/文本内联预览、独立「工作区文件」面板、Agent 产出文件自动入库与消息卡片回传。
- [x] **M3 · 多用户账号体系与团队协作稳态**：内置邮箱密码注册/登录与 HttpOnly Session Cookie、首位用户自动接管已有工作区、管理员邀请链接（生成/预览/接受/吊销）与 OAuth 扩展表、全链路 API/SSE/Kova 个人会话/沙箱真实 `{ workspaceId, userId }` 隔离、多人群聊非阻塞入队续跑与僵死 Run 自动自愈、「设置 → 成员与邀请」与侧边栏账户菜单。
- [x] **全仓架构重构**：服务端基础设施收口至 `server/infra/`、`runtime-repo.ts` 与 `workbench-repo.ts` 彻底领域化、`workbench-store.ts` 拆分为 5 个切片、`components/workbench/` 全面迁入 `features/*`、4 个超千行 UI 组件模块化拆解（详见 [REFACTORING.md](./REFACTORING.md)）。

---

## 6. 本地研发速查

### 6.1 本地 / 单机容器依赖（Docker / Podman）

> Docker 与 Podman CLI 兼容，常规开发与 Linux 服务器部署可直接使用 Docker；在 Mac Apple Silicon 等 Docker Desktop 兼容性不佳的环境中可直接无缝切换为 Podman。

| 服务              | 容器名 / 镜像                                               | 端口              | 说明                                |
| ----------------- | ----------------------------------------------------------- | ----------------- | ----------------------------------- |
| PostgreSQL 15     | `postgres:15.20-alpine`                                     | `:5432`           | 业务数据、账号与会话指针（25 张表） |
| Redis 7           | `redis:7-alpine`                                            | `:6379`           | 实时事件、锁、心跳、唤醒、群聊队列  |
| RustFS (S3)       | `kova-rustfs` (`rustfs/rustfs:latest`)                      | `:9000` / `:9001` | 对象存储与 SigV4 预签名上传/下载    |
| 云端 Harness 沙箱 | `kova-harness-{ws}-{user}` (`kova-sandbox-template:latest`) | 出站反向连接      | 按人按需拉起，空闲 15 分钟自动销毁  |

### 6.2 常用研发命令

```bash
pnpm dev                                              # 启动 apps/web (http://localhost:3000)
pnpm run cli:build                                    # 编译 @kova/protocol、@kova/tools 与 @kova/runtime
pnpm run sandbox:build                                # 自动选用 Docker / Podman 重建云端 Harness 沙箱镜像
pnpm run format:check && pnpm run typecheck && pnpm run lint  # 全仓格式、类型与静态检查
```
