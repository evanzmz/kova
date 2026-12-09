# Kova

**面向团队与个人的多端实时 AI 协作工作台** —— 把「多人群聊讨论 → 任务拆解与看板追踪 → 专属任务执行会话 → 私人调度秘书 → 工作区文件与产物 → 本地 / 云端 AI CLI 执行」融在一个统一工作台中。

---

## 核心特性

### 1. 多人群聊与实时 AI 协作

- **人机同群与多 Agent Team 协作**：每个群聊默认配备云端 **Kova（`@kova`）** 助手，同时支持将本机桥接的 **Antigravity (`agy`) / Claude Code / Codex / Hermes / Pi / ZCode** 等 31 款 AI CLI 拉入同群协作；提及多个 Agent 触发复杂任务时，由 Kova 队长拆解 DAG 并行调度队员（子 Agent 输出只读展示，一切调度统一由队长总控完成）。
- **右侧内置任务面板**：群聊右侧默认展示当前群关联的精简任务表，可直接切换状态、新建任务或点击跳转任务详情；顶部收敛保留「任务」「群公告」「历史信息」「添加成员」「群设置」入口，支持检索思维链/附件/工具调用历史。
- **思维链与工具执行可视化**：流式展示模型推理过程（可折叠、自动跟随滚动、一键复制）与分类配色的工具调用轨迹。

### 2. 类 Linear 任务看板与专属执行会话

- **看板 & 表格双视图**：支持 5 列看板（待规划 / 待办 / 进行中 / 审核中 / 已阻塞）、拖拽排序、优先级与状态胶囊快捷切换。
- **任务专属执行会话**：待办任务可直接点击「执行」启动会话并自动进入进行中；进行中任务可在详情页发起多个独立私聊执行会话（未发送消息即退出的空会话自动清理，不污染历史记录），并汇总产出资产、评论与活动流。

### 3. 个人 `kova` 秘书与自定义智能体

- **私人调度秘书**：每位成员在各工作区拥有独立隔离的 `kova` 秘书，可跨群聊、任务看板与工作区文件进行上下文感知调度。
- **自定义智能体**：支持配置角色人设、系统提示词与绑定模型，既可在群聊中 `@` 协同，也可单独发起一对一会话。

### 4. 本地 CLI 桥接 & 云端按需沙箱

- **本机运行时桥接（`@kova/runtime`）**：零第三方运行时依赖，支持 4 层本地探测（PATH / 交互式登录 Shell / 桌面端 App Bundle / 并发版本门禁）与每 2 分钟免重启热发现，将你电脑上的 **Antigravity CLI (`agy`)**、**Claude Code**、**Codex CLI**、**Hermes Agent**、**Pi CLI**、**ZCode** 等 31 款 AI CLI 安全接入网页工作台，直接操作本地代码仓库。
- **云端 Harness 沙箱（`@kova/sandbox`）**：支持基于 Podman（含 Docker 兼容容器环境）或 CubeSandbox MicroVM 按需拉起隔离容器，通过 `@kova/tools` 原生 Pi Extension 注入工作区与 Agent Team 队长工具，活跃期间热复用、空闲自动回收，产物与状态持久保存在挂载卷及 S3 / RustFS 中。

### 5. 多模型服务商兼容与安全加密

- 集中配置 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter 及自定义兼容端点，支持模型发现、连通性测试与推理强度控制；API Key 使用 AES-256-GCM 加密存储。

---

## 系统架构与 Monorepo 结构

Kova 采用 **「轻控制面 + 统一桥接 + 隔离 Harness 沙箱 + 挂载卷持久化」** 架构（详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)）：

```text
kova/
├── apps/
│   └── web/                  # @kova/web · Next.js 16 + Drizzle ORM + Zustand 控制面与 Web 工作台
├── packages/
│   ├── protocol/             # @kova/protocol · 零依赖共享协议、31 款本地 CLI 目录与模型兼容契约
│   ├── tools/                # @kova/tools · 原生 Pi Extension（含 Agent Team 队长工具与拦截 Hooks）及 MCP Server
│   ├── runtime/              # @kova/runtime · 零依赖本地 / 沙箱 AI CLI 桥接守护进程
│   ├── context-engine/       # @kova/context-engine · 分层上下文编译与 Token 预算控制
│   ├── sandbox/              # @kova/sandbox · Podman / CubeSandbox 按需隔离沙箱驱动
│   └── storage/              # @kova/storage · 本地文件系统 / S3 (RustFS) 卷存储适配
├── sandboxes/                # 云端 Harness 沙箱容器镜像与启动脚本
├── deploy/                   # 本地对象存储（RustFS）等部署编排文件
└── docs/                     # 架构说明、重构记录与路线图
```

---

## 技术栈

- **前端框架**：Next.js 16（App Router）、React 19、TypeScript、Tailwind CSS v4、coss UI、Motion、Zustand
- **数据与实时**：PostgreSQL + Drizzle ORM、Redis（`ioredis`）+ Server-Sent Events (SSE)
- **包管理与工程化**：Node.js >= 24、pnpm Workspace、ESLint、Prettier

---

## 本地快速启动

### 1. 启动必备条件（缺一不可）

启动 Kova 前，请确保本机已安装并正常运行以下基础环境：

1. **Docker 容器环境（含 Podman）** — **必备**
   - 云端默认智能体（`Kova` / Cloud Harness 沙箱）依赖容器环境按需拉起隔离沙箱执行任务。
   - 本地开发默认使用 **Podman**（需先启动 Podman Machine，例如 `podman machine init && podman machine start`），也可在兼容的 **Docker** 环境下构建与运行沙箱镜像。
2. **PostgreSQL**（默认端口 `5432`）— **必备**
   - 用于存储工作区、群聊消息、任务看板、Agent Team 调度状态与会话持久化数据。
3. **Redis**（默认端口 `6379`）— **必备**
   - 用于实时事件总线（SSE）、分布式执行锁、运行节点心跳保活与 Agent Team 唤醒协调。
4. **Node.js `>= 24.0.0` & `pnpm`** — **必备**
   - 用于构建与运行 Monorepo 依赖和 Next.js 控制面。

> 若本机未单独安装 PostgreSQL / Redis，可直接通过 Docker 或 Podman 启动容器实例，并在 `.env` 中填入对应连接串。

### 2. 安装依赖与配置环境变量

```bash
pnpm install
cp .env.example .env
```

确认 `.env` 中的 `DATABASE_URL`（PostgreSQL）、`REDIS_URL`（Redis）以及容器沙箱配置（默认 `KOVA_SANDBOX_DRIVER="podman"`，本地文件系统 `~/.kova` 作为存储卷）。

### 3. 构建共享包与沙箱镜像、同步数据库并启动

```bash
# 构建 @kova/protocol、@kova/tools、@kova/runtime
pnpm run cli:build

# 构建云端 Harness 沙箱镜像（Podman 默认；如用 Docker 可将 podman 替换为 docker）
pnpm run sandbox:build

# 推送 Drizzle Schema 到 PostgreSQL
pnpm run db:push

# 启动 Web 开发服务器（http://localhost:3000）
pnpm run dev
```

打开浏览器访问 [http://localhost:3000](http://localhost:3000)，注册账号后即可创建工作区、配置模型服务商并开始协作。

### 升级已有部署

本仓库使用 `db:push`（无迁移目录）。拉取新代码后，**必须先同步数据库、再升级 Web 与本地桥接**，否则新列缺失会让运行时注册与执行全部失败：

```bash
pnpm install
pnpm run db:push          # 先加列，例如 agent_runtimes.models / session_reasoning
pnpm run cli:build
pnpm run dev
```

若顺序反了，接口会直接提示「数据库结构过旧：缺少 agent_runtimes.models / session_reasoning 列」，重新按上面顺序执行即可。

---

## 接入本地 Coding CLI（支持 31 款 AI CLI 自动探测）

1. 在网页端进入 **「设置 → 运行时 → 连接本地机器」**，生成专属 `mrt_` 凭证；
2. 在需要接入的本机终端执行（仓库开发环境下可直接使用编译产物）：

```bash
pnpm cli connect --server http://localhost:3000 --token <mrt_token> --cwd /path/to/your/repo
```

首次连接成功会将配置保存至 `~/.kova/runtime.json`，自动探测本机已安装的 **Antigravity (`agy`)**、**Claude Code (`claude`)**、**Codex (`codex`)**、**Hermes (`hermes`)**、**Pi (`pi`)**、**ZCode (`zcode`)** 等 31 款主流 AI CLI；后续新安装或升级工具后，守护进程会在 2 分钟内自动热同步上线，无需重启。也可以先运行 `pnpm cli probe` 查看本机探测结果与版本校验详情。

---

## 常用脚本

| 命令                     | 说明                                                  |
| ------------------------ | ----------------------------------------------------- |
| `pnpm run dev`           | 启动 Next.js 开发服务器                               |
| `pnpm run cli:build`     | 编译 `@kova/protocol`、`@kova/tools`、`@kova/runtime` |
| `pnpm run build`         | 全量构建 CLI 包与 Web 应用                            |
| `pnpm run typecheck`     | 运行全工作区 TypeScript 类型检查                      |
| `pnpm run lint`          | 运行 ESLint 检查                                      |
| `pnpm run format`        | 使用 Prettier 格式化代码                              |
| `pnpm run db:push`       | 同步 Drizzle Schema 至 PostgreSQL                     |
| `pnpm run sandbox:build` | 使用 Podman 构建云端沙箱镜像                          |

---

## 更多文档

- [系统架构与业务模型](docs/ARCHITECTURE.md)
- [演进路线图](docs/ROADMAP.md)
- [重构记录](docs/REFACTORING.md)
