<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

---

## Kova Monorepo Architecture & Directory Placement Guide

> **Always read this section before adding new features or modules.**
> Kova uses a strict **pnpm workspace Monorepo** (`apps/*` + `packages/*` + `sandboxes/*` + `deploy/*`).

### 1. Monorepo Package DAG & Execution Pipeline

```text
                       @kova/protocol (zero-dep pure contracts)
                        ▲     ▲     ▲     ▲     ▲
        +---------------+     |     |     |     +---------------+
        |                     |     |     |                     |
  @kova/storage   @kova/context-engine  |               @kova/tools
        ▲                     ▲           |                (builtin + custom + MCP)
        |                     |           |                     ▲
  @kova/sandbox              |           |               @kova/runtime
 (Docker/Podman/Cube)         |           |              (bridge CLI + drivers)
        ▲                     ▲           ▲
        +---------------------+-----------+
                              |
                   apps/web (@kova/web · Next.js 16)
```

**Unified Execution Pipeline:**

```text
用户请求 (apps/web/src/app/api/**)
  ──▶ 业务层 (apps/web/src/server/domains/* : 群聊 / 任务 / kova / 文件上传 / 沙箱 / 模型提供商)
  ──▶ Context Engine (@kova/context-engine : 按业务面编译上下文块、Token 预算与 Prompt)
  ──▶ Agent 统一调度层 (apps/web/src/server/agent/* : 路由决策 + PG harness_sessions 指针)
  ──▶ 统一桥接层 (@kova/runtime : 反向连接控制面、SSE 唤醒、流式事件与产物回传)
        ├── 本地 Harness 节点     ──▶ 用户本机 CLI (codex / claude / pi) + @kova/tools MCP
        └── 云端 Harness 沙箱     ──▶ @kova/sandbox (按需拉起 · 滑动保活 · 空闲释放，Docker / Podman / CubeSandbox)
                                      + 挂载卷 (/kova/user & /kova/workspace) + @kova/storage (RustFS S3)
```

> 完整背景、业务模型、架构图与现状清单见 `docs/ARCHITECTURE.md`。

**Strict Boundaries:**

1. **`apps/web/src/app/api/**` (Thin Transport Layer)**: Only parse/validate requests, authenticate (resolve `{ workspaceId, userId }`), call `apps/web/src/server/domains/*`, and format HTTP/SSE responses. Do **not** inline raw SQL or prompt strings in `route.ts`.
2. **`apps/web/src/server/domains/*` (Business Domains)**: Owns collaboration concepts (workspaces, rooms, tasks, assets, files/uploads, sandboxes, providers, secretary, commands). Persists user input, compiles domain context via `@kova/context-engine`, calls `apps/web/src/server/agent/*`, persists outputs, and broadcasts Redis events.
3. **`apps/web/src/server/agent/*` (Unified Agent Layer)**: Single entry point (`runAgent`, `inspectAgentSession`, `deleteAgentSessionSnapshot`) routing between Local Bridge (`@kova/runtime`) and on-demand Cloud Harness Sandboxes (`@kova/sandbox`), maintaining lightweight PostgreSQL `harness_sessions` pointers.
4. **`packages/protocol` (`@kova/protocol`)**: Zero-dependency shared contracts (execution surfaces, provider schemas, daemon bridge protocol, Pi-aligned canonical event union). Single source of truth across `apps/web` and `packages/*`.
5. **`packages/context-engine` (`@kova/context-engine`)**: Pure, framework-agnostic context compiler (`P0` identity contract → `P1` working window → `P2` lightweight index → `P3` optional pull / token budgeter). Never imports Next.js or DB code.
6. **`packages/storage` (`@kova/storage`)**: `StorageAdapter` (`S3Storage` for RustFS/S3 + `LocalFsStorage`), multi-tenant path jail (`users/{userId}/*`, `workspaces/{workspaceId}/{files,uploads,artifacts,agents,skills}`).
7. **`packages/sandbox` (`@kova/sandbox`)**: Business-agnostic Cloud Harness Sandbox drivers (OCI container driver compatible with **Docker / Podman** for local dev & single-host deployments, plus `CubeSandboxProvider` for production MicroVMs).
8. **`packages/tools` (`@kova/tools`)**: Built-in & custom tools (`src/custom/`) + zero-dependency standard MCP Server (`kova-mcp`) shared by Cloud Harness Sandboxes and local CLIs. Never holds direct DB credentials; calls control plane APIs with scoped token.
9. **`packages/runtime` (`@kova/runtime`)**: Zero-dependency reverse-bridge CLI (`transport/`, `probe/`, `context/`, `drivers/{pi,codex,claude}`) running on user laptops and inside Cloud Harness Sandboxes.
10. **`sandboxes/` & `deploy/`**: `sandboxes/` holds container/MicroVM image definitions (`sandboxes/pi/Dockerfile`, `entrypoint.sh`); `deploy/` holds infrastructure stack configs (`deploy/local/rustfs.yml`, `volume-s3.rustfs.conf.example`).

---

### 2. Where Should New Code Go?

| What you are adding                                                                                               | Target directory                            | Notes                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Shared protocol types, daemon contract, canonical events, provider presets                                        | `packages/protocol/src/`                    | Zero runtime dependencies                                                                             |
| Prompt templates, context blocks, budgeter, summarizer, surface compilers                                         | `packages/context-engine/src/`              | Pure TypeScript, zero Next.js/DB imports                                                              |
| S3 / RustFS / LocalFs storage drivers, upload/artifact path conventions                                           | `packages/storage/src/`                     | Tenant path jail & `StorageAdapter`                                                                   |
| Cloud Sandbox provider drivers (Docker / Podman container & CubeSandbox MicroVM)                                  | `packages/sandbox/src/providers/`           | Business-agnostic container/VM lifecycle                                                              |
| Custom Agent tools & MCP Server (`kova-mcp`)                                                                      | `packages/tools/src/custom/`                | Once registered, works across Pi / Codex / Claude in cloud & local                                    |
| Local / sandbox CLI bridge (`@kova/runtime`), new CLI drivers                                                     | `packages/runtime/src/`                     | `drivers/`, `transport/`, `context/`, `probe/`; built via `pnpm cli:build`                            |
| Sandbox Dockerfiles, entrypoints, MicroVM templates                                                               | `sandboxes/<name>/`                         | Built via `pnpm run sandbox:build`                                                                    |
| Local / prod infra compose & volume plugin configs                                                                | `deploy/{local,prod}/`                      | PG / Redis / RustFS / CubeSandbox volume configs                                                      |
| New business domain (Auth, Workspaces, Rooms, Tasks, Files, Runtimes, Sandboxes, Secretary, Providers, Workbench) | `apps/web/src/server/domains/<domain>/`     | Split into `repo.ts` + `service.ts` (`runtimes/` split by token/machine/run)                          |
| Server infrastructure (Redis, Realtime Pub/Sub/Locks/Queue, SSE, Daemon Auth, Crypto)                             | `apps/web/src/server/infra/`                | Server-only; never place DB/Redis code in `apps/web/src/lib/`                                         |
| HTTP / SSE Route Handlers                                                                                         | `apps/web/src/app/api/<resource>/`          | Thin wrapper delegating to `server/domains/*`                                                         |
| Feature-specific React UI                                                                                         | `apps/web/src/features/<feature>/`          | `auth/`, `shell/`, `chat/`, `secretary/`, `tasks/`, `runtimes/`, `files/`, `prompt-bar/`, `settings/` |
| Reusable non-domain UI primitives & shared display helpers                                                        | `apps/web/src/components/{ui,chat,shared}/` | coss ui primitives, `@coss/chat`, `ProductBrandIcon`; keep domain-free                                |
| Client/universal utilities (`cn`, file upload, time formatting, composer)                                         | `apps/web/src/lib/`                         | Pure browser-safe utilities only                                                                      |
| Client state & realtime store slices                                                                              | `apps/web/src/stores/workbench/`            | Modular Zustand slices (`infra`, `navigation`, `tasks`, `chat`, `realtime`)                           |

---

### 3. Project Conventions

- **Persistence, Storage & Tenant Isolation**:
  - Structured business state and lightweight session pointers (`harness_sessions`) live in **PostgreSQL** (`apps/web/src/db/schema.ts`) with **Redis** for Pub/Sub real-time sync, execution locks, runtime heartbeats, and daemon wakeups.
  - Harness native session `.jsonl` files, tenant files, uploads, artifacts, custom agents, and tenant skills go through `@kova/storage` (`StorageAdapter`: `LocalFsStorage` or `S3Storage` against RustFS/S3), strictly path-jailed by tenant:
    - Personal scope: `users/{userId}/{sessions,files,agents,skills,.pi-agent}` (mounted as `/kova/user` inside cloud sandboxes)
    - Shared workspace scope: `workspaces/{workspaceId}/{sessions,files,uploads,artifacts,agents,skills}` (mounted as `/kova/workspace` inside cloud sandboxes)
  - Next.js control plane (`apps/web`) never embeds Pi SDK or executes shell/file tools on the host; all agent execution happens inside isolated Cloud Harness Sandboxes (`@kova/sandbox`) or user-bridged Local Harness CLIs via `@kova/runtime`.
- **UI & Icons**:
  - Use **coss ui** primitives (`apps/web/src/components/ui/*`, `apps/web/src/components/chat/*`) following `.agents/skills/coss`.
  - **Product / AI model / CLI brand icons** (DeepSeek, Codex, ClaudeCode, OpenAI, Gemini, GitHub, MCP): use **`@lobehub/icons`** via `ProductBrandIcon`.
  - **Interface icons**: use **`lucide-react`** with `className="size-..."` and `aria-hidden="true"` on decorative icons.
- **Checks & Build Hygiene**:
  - Run `pnpm run format:check && pnpm run typecheck && pnpm run lint` after changes (plus `pnpm run cli:build` if `packages/runtime/` or `packages/tools/` changed, and `pnpm run sandbox:build` if `sandboxes/` changed).
  - Never run `next build` while `next dev` is running against the same `apps/web/.next/` directory; stop `next dev`, build, then clear `apps/web/.next` before restarting `pnpm dev`.
  - Browser/UI manual testing is handled directly by the user unless explicitly requested.
