# Kova 代码重构与审查指南

> 日期：2026-12-07  
> 适用范围：M1–M3 完成后、进入 M4 生产上线前的全仓代码审查基准。

---

## 1. 本次重构的目标与背景

经过 M1（Agent 工具链与模型同步）、M2（文件上传与产物闭环）和 M3（多用户账号、邀请与全链路隔离）的快速迭代后，全仓功能已闭环，但全仓审视暴露出 **6 类结构性技术债**：

1. **`src/lib/` 混杂服务端数据库与 Redis 基础设施**：`redis.ts`、`realtime.ts`、`daemon-auth.ts`、`runtime-repo.ts`、`workbench-repo.ts` 长期滞留在通用 `src/lib/` 中，与 `src/server/infra/` 和 `src/server/domains/` 职责边界不清。
2. **超大单文件难以阅读与维护**：
   - `stores/workbench-store.ts` 膨胀至 **2,880 行**（且群聊 / 任务会话 / Kova 直连会话 3 套 SSE 消费逻辑高度重复）；
   - `lib/runtime-repo.ts` 达 **1,023 行**（混杂 Token、Machine/Runtime、AgentRun 与僵死巡检 4 类逻辑）；
   - 4 个前端组件超过千行（`task-detail-tab.tsx` 1,172 行、`agent-prompt-bar.tsx` 1,099 行、`task-board-panel.tsx` 1,087 行、`model-providers-section.tsx` 1,068 行）。
3. **SSE 响应流样板代码重复 3 次**：`rooms/service.ts`、`tasks/session-service.ts`、`secretary/service.ts` 各自手写 `TextEncoder`、`formatSseEvent`、`ReadableStream` 和 SSE Headers。
4. **前端目录双轨并存**：`AGENTS.md` 约定业务 UI 位于 `src/features/*`，但工作台外壳、群聊、任务与运行时面板仍滞留在旧 `src/components/workbench/` 中；同时存在仅 1 个文件的孤立目录 `src/shared/types/secretary.ts` 与空目录 `src/server/domains/connectors/`。
5. **类型重复定义与编译告警**：`TaskStatus` / `TaskPriority` / 映射表在 `types/workbench.ts` 与 `@kova/protocol` 中重复声明；`packages/sandbox/src/providers/podman.ts` 在 `next build` 时触发 4 条 Turbopack 路径追踪警告。
6. **架构与规划文档滞后**：`docs/ARCHITECTURE.md` 与 `docs/ROADMAP.md` 仍停留在 M1 之前的旧路径描述。

---

## 2. 重构变更全景

### 2.1 服务端基础设施收口（`apps/web/src/server/infra/`）

| 原位置                       | 新位置                            | 职责说明                                                                                           |
| ---------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------- |
| `src/lib/redis.ts`           | `src/server/infra/redis.ts`       | Redis 客户端单例与 Pub/Sub 独立连接工厂                                                            |
| `src/lib/realtime.ts`        | `src/server/infra/realtime.ts`    | 全局事件广播、分布式执行锁、心跳、Daemon 唤醒、群聊跟进队列                                        |
| `src/lib/daemon-auth.ts`     | `src/server/infra/daemon-auth.ts` | Daemon / 内部工具 API 的 Bearer Token 校验                                                         |
| _(3 处重复样板)_             | `src/server/infra/sse.ts`         | 新增统一 `SSE_HEADERS`、`formatSseEvent`、`createSseResponse`，精简 3 个业务流服务 ~115 行重复代码 |
| `src/server/infra/crypto.ts` | `src/server/infra/crypto.ts`      | 保持不变（AES-256-GCM 密钥加解密）                                                                 |

清理结果：`apps/web/src/lib/` 现只保留 **7 个纯前端/通用工具文件**（`utils.ts`、`file-upload.ts`、`time-utils.ts`、`composer-{clipboard,document,editor,query}.ts`），**零服务端 DB / Redis 代码泄漏**。

### 2.2 领域仓储与聚合层拆分

- **拆分 `lib/runtime-repo.ts`（1,023 行）→ `src/server/domains/runtimes/`**：
  - `tokens-repo.ts`（~110 行）：桥接 Token 签发、鉴权、归属查询与吊销；
  - `machines-repo.ts`（~430 行）：按人投影云端 Harness 状态 + 本机节点列表、Daemon 注册、心跳与删除；
  - `runs-repo.ts`（~280 行）：`agent_runs` 入队、原子认领（`FOR UPDATE SKIP LOCKED`）、完成上报、活跃查询与 `reapStaleAgentRuns()` 自愈；
  - `index.ts`：领域统一导出。
- **退役 `lib/workbench-repo.ts`（476 行）**：
  - `harness_sessions` 指针操作迁入 `src/server/agent/sessions-repo.ts`（~80 行）；
  - 工作台聚合查询 `readWorkbenchStore` / `readPiRuntimeInfo` / `getDefaultMembers` 迁入 `src/server/domains/workbench/service.ts`（~320 行）；
  - 全仓 49 处调用方改为直接引用各自所属领域仓储（`rooms/repo`、`tasks/repo`、`workspaces/repo`、`runtimes` 等）。
- **删除死目录与孤立文件**：移除空目录 `src/server/domains/connectors/`，将 `src/shared/types/secretary.ts` 合并入 `src/types/workbench.ts`，并复用 `@kova/protocol` 中的 `TaskStatus` / `TaskPriority` 及中文标签映射消除重复定义。

### 2.3 Zustand Store 切片化（2,880 行 → 7 个专注模块）

`apps/web/src/stores/workbench/`：

| 文件                              | 行数 | 职责                                                                                                          |
| --------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------- |
| `types.ts`                        | ~200 | 完整 `WorkbenchStoreState` 契约与共享辅助类型                                                                 |
| `sse-client.ts`                   | ~110 | 共享 `consumeSseResponse`、`parseSseChunk`、`upsertToolCallTrace` 与 `AbortController` / `EventSource` 注册表 |
| `slices/infra-slice.ts`           | ~370 | 认证状态 (`fetchState` / `logout`)、工作区/群聊创建、文件/运行时/沙箱/模型服务商 CRUD                         |
| `slices/navigation-slice.ts`      | ~195 | 多标签页、浏览历史前进后退、侧边栏、设置子页与看板筛选偏好                                                    |
| `slices/tasks-slice.ts`           | ~275 | 任务 CRUD、拖拽重排、评论、资产、任务会话管理                                                                 |
| `slices/chat-slice.ts`            | ~590 | 群聊 / 任务会话 / Kova 直连会话流式发送与中断、草稿、执行偏好、连接器与 `/compact` `/session`                 |
| `slices/realtime-slice.ts`        | ~420 | `/api/events` SSE 生命周期与按域分组的实时事件 Reducer                                                        |
| `index.ts` + `workbench-store.ts` | ~55  | 切片组合、`persist` 持久化配置与兼容导出入口                                                                  |

### 2.4 前端目录对齐 `features/*` 与 4 个超大组件拆解

- **彻底移除旧 `src/components/workbench/`**：
  - 迁入 `src/features/shell/`（`kova-workbench`、`left-nav-sidebar`、`browser-tab-bar`）；
  - 迁入 `src/features/chat/`（`group-chat-panel`）；
  - 迁入 `src/features/tasks/`（任务看板、详情、会话、状态与优先级图标）；
  - 迁入 `src/features/runtimes/`（`runtimes-panel`）；
  - 通用展示组件 `brand-icons.tsx` 迁入 `src/components/shared/`，时间格式化 `time-utils.ts` 迁入 `src/lib/`。
- **4 个超千行组件拆解对照**：

| 原文件                                          | 原行数 | 拆解后结构                                                                                                                 |
| ----------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------- |
| `features/prompt-bar/agent-prompt-bar.tsx`      | 1,099  | `agent-prompt-bar.tsx` (365) + `prompt-toolbar.tsx` (410) + `use-prompt-attachments.ts` (185)                              |
| `features/settings/model-providers-section.tsx` | 1,068  | `model-providers-section.tsx` (315) + `provider-card.tsx` (195) + `provider-form-dialog.tsx` (375)                         |
| `features/tasks/task-board-panel.tsx`           | 1,087  | `task-board-panel.tsx` (265) + `task-kanban-view.tsx` (285) + `task-table-view.tsx` (340) + `task-create-dialog.tsx` (165) |
| `features/tasks/task-detail-tab.tsx`            | 1,172  | `task-detail-tab.tsx` (445) + `task-sidecar-panel.tsx` (315) + `task-asset-dialogs.tsx` (280)                              |

### 2.5 构建与静态分析卫生

- 在 `packages/sandbox/src/providers/podman.ts` 对宿主机 `~/.pi/agent` 兼容检测路径添加 `/* turbopackIgnore: true */`，消除 `next build` 的 4 条 Turbopack 全仓追踪警告。
- 修复 `use-prompt-attachments.ts` 与 React 19 Compiler `react-hooks/refs` 规范对齐（Hook 返回纯状态与回调，不混入 `RefObject`）。
- 清理 `use-chat-scroll.ts` 与 `composer-editor.ts` 的未使用变量告警。

---

## 3. 重构前后量化指标对比

| 指标                                 | 重构前                    | 重构后                                                                |
| ------------------------------------ | ------------------------- | --------------------------------------------------------------------- |
| 单体 > 1,000 行源码文件数            | **6 个**（最大 2,880 行） | **0 个**（所有业务文件均 < 900 行）                                   |
| `src/lib/` 内服务端 DB/Redis 文件数  | 5 个（混杂前后端）        | **0 个**（100% 纯前端/通用工具）                                      |
| `app/api/**` 直接 import `@/db` 次数 | 0 次                      | **0 次**（持续守住薄路由红线）                                        |
| `components/workbench/` 遗留目录     | 12 个混杂文件             | **已移除**（全面归位 `features/*`）                                   |
| `next build` Turbopack 警告数        | 4 条                      | **0 条**                                                              |
| ESLint Error / 业务 Warning          | 0 Error / 4 Warning       | **0 Error / 0 业务 Warning**（仅保留 1 条上游 Composer 原始依赖提示） |

---

## 4. 审查推荐阅读顺序（15 分钟快速走读）

建议按**自顶向下、先边界后实现**的顺序进行代码审查：

1. **架构与边界总览**：先浏览 [ARCHITECTURE.md](./ARCHITECTURE.md) 与 [AGENTS.md](../AGENTS.md)，核对包 DAG 与目录放置规则。
2. **协议与数据模型**：
   - `packages/protocol/src/{auth,files,execution,daemon,providers}.ts`
   - `apps/web/src/db/schema.ts`（25 张表及租户索引）
3. **服务端基础设施与鉴权红线**：
   - `apps/web/src/server/infra/{redis,realtime,sse,daemon-auth,crypto}.ts`
   - `apps/web/src/server/domains/auth/{password,session,service}.ts`
4. **核心执行链路（重点审查）**：
   - `apps/web/src/server/agent/{index,local-bridge,sessions-repo}.ts`
   - `apps/web/src/server/domains/rooms/service.ts`（多人群聊非阻塞入队 + 自动续跑）
   - `apps/web/src/server/domains/runtimes/{tokens-repo,machines-repo,runs-repo}.ts`（含 `reapStaleAgentRuns` 自愈）
   - `apps/web/src/server/domains/sandboxes/service.ts`（按人隔离云端沙箱 + Idle Reaper）
   - `apps/web/src/app/api/events/route.ts`（按人/按工作区实时过滤 SSE）
5. **独立子包审查**：
   - `packages/tools/src/`（12 个 MCP 工具与权限门控）
   - `packages/runtime/src/`（Bridge Daemon + Pi/Codex/Claude 驱动）
   - `packages/storage/src/drivers/s3.ts`（SigV4 预签名与路径沙箱）
6. **前端状态与业务模块**：
   - `apps/web/src/stores/workbench/`（`index.ts` → `sse-client.ts` → `slices/*`）
   - `apps/web/src/features/{auth,shell,chat,tasks,prompt-bar,settings,files}/`

---

## 5. 回归验证记录

所有重构完成后均已通过以下验证（详见终端执行日志）：

- `pnpm run cli:build`（`@kova/protocol`、`@kova/tools`、`@kova/runtime`）
- `pnpm run format:check && pnpm run typecheck && pnpm run lint`（7 个工作区包全绿）
- `pnpm --filter @kova/web build`（Next.js 16 生产构建 36/36 路由通过，0 Warning）
- 实时多用户 HTTP E2E 回归测试（8/8 项全通过：未登录 401、首用户接管、邀请注册与角色 403、多人群聊非阻塞跟进队列、跨工作区严格 403、登出/登录与邀请吊销）
