# Kova Infrastructure & Deployment Configs

本目录集中管理基础依赖服务（PostgreSQL / Redis / RustFS S3 / CubeSandbox 卷插件）的本地与生产编排配置，与 `sandboxes/` 沙箱镜像源码严格分离。

- `local/rustfs.yml`：本地 RustFS 对象存储 Compose（S3 `:9000` / Console `:9001`，默认账号 `rustfsadmin` / `rustfsadmin`）。
- `local/volume-s3.rustfs.conf.example`：生产 CubeSandbox 宿主机 `cube-volume-s3` 对接 RustFS 的插件配置模板。
