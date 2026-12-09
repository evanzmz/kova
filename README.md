# Kova

**以通用 Super Agent 为核心的新一代多端 AI 协作工作台**

日常事务由 **Kova Super Agent** 独立全能闭环——写代码、跑沙箱、拆任务、产文件无所不能；遇到复杂工程或专业场景时，Kova 会主动编排并调度 **Claude Code / Codex / Antigravity (`agy`) / Hermes / Pi / ZCode 等 31 款本地 AI CLI 与自定义专业 Agent** 并行协同，把「人机群聊 → 任务拆解与看板 → 多 Agent 并行执行 → 文件与产物交付」完整打通在同一张工作台上。

---

## 核心特性

### 1. 全能 Super Agent `Kova`：单兵能打，复杂时拉队协同

- **几乎什么都能做的通用 AI**：每位成员在工作区都拥有独立隔离的 **Kova** 专属直连空间与云端沙箱，自动感知全工作区的群聊上下文、任务看板与文件库——调研分析、编写与运行代码、处理附件、规划任务、输出交付物，一气呵成。
- **必要时主动召唤其他 Agent 做到更好（Agent Team）**：面对跨领域或需要操作本机代码仓库的复杂任务，Kova 不会勉强硬扛，而是自动化身总控编排者（Orchestrator），按 DAG 拆解子任务并并行调度最擅长的专业 Agent 或本机编码 CLI 分头攻坚，统一汇总评审并交付最终成果。
- **自定义专业 Agent**：按岗位与领域自由打造专属智能体（独立人设、系统提示词与绑定模型），既支持 1v1 深度协作，也能随时加入群聊与 Kova 编队作战。

### 2. 人机同群实时协作 & 全链路执行可视化

- **人机同群与多 Agent 协同**：每个群聊默认坐镇云端 **Kova（`@kova`）**，同时支持将本机桥接的 **Antigravity (`agy`) / Claude Code / Codex / Hermes / Pi / ZCode** 等 31 款 AI CLI 与自定义智能体拉入同群实时协作；多人类并发发言非阻塞入队，自动跟进续跑不丢上下文。
- **右侧内置任务面板**：群聊右侧直接呈现当前群关联的精简任务表，边讨论边拆任务、切状态或一键跳转详情；顶部收敛保留「任务」「群公告」「历史信息」「添加成员」「群设置」入口，支持检索思维链、附件与工具调用历史。
- **透明可控的执行轨迹**：流式展示模型推理过程（可折叠、自动跟随滚动、一键复制）与分类配色的工具调用轨迹，产物文件自动归档并以卡片回传。

### 3. 类 Linear 任务看板 & 专属执行会话

- **看板 & 表格双视图**：支持 5 列看板（待规划 / 待办 / 进行中 / 审核中 / 已阻塞）、拖拽排序、优先级与状态胶囊快捷切换。
- **任务专属执行会话**：待办任务一键「执行」即可开启独立执行会话并自动进入进行中；进行中任务可在详情页并发多条独立会话（未发送消息即退出的空会话自动清理，不污染历史记录），并自动沉淀交付物资产、评论与活动流。

### 4. 云端按需隔离沙箱 & 31 款本地 AI CLI 零侵入桥接

- **云端 Harness 沙箱（`@kova/sandbox`）**：支持基于 **Docker / Podman** 标准容器环境或 **CubeSandbox MicroVM** 按需拉起隔离沙箱，通过 `@kova/tools` 原生 Pi Extension 与安全 Hooks 注入工作区操作和 Agent Team 调度工具；活跃期间热复用、空闲自动回收，会话与产物持久保存在挂载卷及 S3 / RustFS 中。
- **本机运行时桥接（`@kova/runtime`）**：零第三方运行时依赖，支持 4 层本地探测（PATH / 交互式登录 Shell / 桌面端 App Bundle / 并发版本门禁）与每 2 分钟免重启热发现，一条命令即可将你电脑上的 **Antigravity CLI (`agy`)**、**Claude Code**、**Codex CLI**、**Hermes Agent**、**Pi CLI**、**ZCode** 等 31 款 AI CLI 安全接入网页工作台，让云端 Kova 直接联动本地代码仓库。

### 5. 多模型服务商兼容与安全加密

- 集中配置 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter 及任意兼容端点，支持自动模型发现、连通性测试与推理强度按轮切换；API Key 使用 AES-256-GCM 加密存储并自动同步至沙箱卷。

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
│   ├── sandbox/              # @kova/sandbox · Docker / Podman 与 CubeSandbox 按需隔离沙箱驱动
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

1. **Docker 或 Podman 容器环境** — **必备**
   - **Kova Super Agent** 的云端 Harness 沙箱依赖标准 OCI 容器环境按需拉起隔离环境执行任务。
   - **Docker** 与 **Podman** 的构建与运行命令基本一致（仅 CLI 命令名不同），默认自动适配本机已安装的 **Docker** 或 **Podman**；日常开发与 Linux 服务器部署直接使用 **Docker** 即可，如果在部分环境（如 Mac M1/M2 等遇到 Docker Desktop 兼容性问题）也可直接改用 **Podman**（需先启动 Podman Machine，例如 `podman machine init && podman machine start`）。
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

确认 `.env` 中的 `DATABASE_URL`（PostgreSQL）、`REDIS_URL`（Redis）以及容器沙箱配置（支持 `KOVA_SANDBOX_DRIVER="docker"` 或 `"podman"`，不填时自动探测；默认使用本地文件系统 `~/.kova` 作为存储卷）。

### 3. 构建共享包与沙箱镜像、同步数据库并启动

```bash
# 构建 @kova/protocol、@kova/tools、@kova/runtime
pnpm run cli:build

# 构建云端 Harness 沙箱镜像（自动识别 docker / podman，也可通过 -- --engine docker|podman 指定）
pnpm run sandbox:build

# 推送 Drizzle Schema 到 PostgreSQL
pnpm run db:push

# 启动 Web 开发服务器（http://localhost:3000）
pnpm run dev
```

打开浏览器访问 [http://localhost:3000](http://localhost:3000)，注册账号后即可创建工作区、配置模型服务商并开始协作。

---

## 接入本地 Coding CLI（支持 31 款 AI CLI 自动探测）

无需发布到 npm，服务端直接自托管 Kova CLI 安装脚本与自动更新包：

1. 在网页端进入 **「设置 → 运行时 → 连接本地机器」**，按弹窗指引两步接入：

```bash
# 1. 安装 Kova CLI（macOS / Linux；Windows PowerShell 使用 irm <server>/install.ps1 | iex）
curl -fsSL http://<your-kova-server>:3000/install.sh | bash

# 2. 启动守护进程
kova-runtime connect --server http://<your-kova-server>:3000 --token <mrt_token> --cwd /path/to/your/repo
```

2. **自动更新**：通过安装脚本部署的 `kova-runtime` 会在启动和运行空闲期自动与服务端比对构建哈希并热更新，也可随时运行 `kova-runtime update` 手动升级。
3. 首次连接成功会将配置保存至 `~/.kova/runtime.json`，自动探测本机已安装的 **Antigravity (`agy`)**、**Claude Code (`claude`)**、**Codex (`codex`)**、**Hermes (`hermes`)**、**Pi (`pi`)**、**ZCode (`zcode`)** 等 31 款主流 AI CLI；后续新安装或升级工具后，守护进程会在 2 分钟内自动热同步上线，无需重启。仓库开发环境下也可直接运行 `pnpm cli connect ...` 或 `pnpm cli probe`。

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
| `pnpm run sandbox:build` | 自动选用 Docker / Podman 构建云端沙箱镜像             |

---

## 更多文档

- [系统架构与业务模型](docs/ARCHITECTURE.md)
- [演进路线图](docs/ROADMAP.md)
- [重构记录](docs/REFACTORING.md)
