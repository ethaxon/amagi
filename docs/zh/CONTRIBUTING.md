# 贡献指南

## 本地开发

本地初始化：

```bash
just setup
```

启动本地开发依赖，包括 PostgreSQL 和本地 Dex OIDC provider：

```bash
just dev-deps
```

本地 API 默认使用 `dev/amagi.config.local.toml`，启动时会对空库应用初始迁移。使用本地 Dex 演示账号 `amagi/amagi` 登录 Dashboard，首次同步前请先创建普通库。

Chrome 扩展开发命令首次运行时会下载 Playwright 管理的 Chrome for Testing，WXT 会将解压扩展加载到独立的持久化开发 profile（`apps/extension-web/.wxt/chrome-for-testing-data`）。

常用循环：

```bash
just dev-api
just dev-dashboard
just dev-extension-chrome
just lint
just typecheck
just test
just build
```

初始化后，可以通过开发 CLI 查找并运行工作区命令。

```sh
just dev-cli --help
just dev-cli dev --help
just dev-cli deps start
just dev-cli api probe
just dev-cli test cli
```

命令分组、本地依赖清理和配置工具见[工程指南](009-REPOSITORY-AND-DELIVERY.md#开发-cli)。

如果非交互 shell 找不到 `mise` 管理的工具，只在该 shell 中包一层执行：

```bash
mise exec --command "just lint"
```

不要仅因为 agent shell 没加载用户 shell 初始化，就把 `mise exec` 写进项目 recipe。

## 构建部署镜像

GitHub Actions 在原生 Linux amd64 和 arm64 runner 上分别编译 API 和迁移程序，并在一个 runner 上构建两种架构共用的 Dashboard 静态文件。Cargo、pnpm store 和 BuildKit 层使用独立缓存。`docker/runtime.Dockerfile` 将编译产物装入运行时镜像。推送到 main 会构建并填充缓存，推送 `v<版本>` 标签会发布对应版本的两个多架构 GHCR 镜像。

缺少本地工具链或排查容器内编译问题时，使用 `docker/build.Dockerfile`，以仓库根目录作为构建上下文。

```sh
docker build -f docker/build.Dockerfile --target api-server -t ghcr.io/ethaxon/amagi-api-server:0.1.0 .
docker build -f docker/build.Dockerfile --target dashboard-web -t ghcr.io/ethaxon/amagi-dashboard-web:0.1.0 .
```

使用自定义镜像标签时，在部署目录的 `.env` 中设置 `AMAGI_API_IMAGE` 和 `AMAGI_DASHBOARD_IMAGE`。

## 编辑文档

根目录保留英文 README、贡献指南和变更日志，`docs/en/` 下的同名入口是真实相对软链接。中文版本和两种语言的编号主题文档直接在各自语言目录编辑。新增页面时补齐对应语言、双向链接和概览索引。链接以源文件所在目录为基准。

Windows 需要支持符号链接的文件系统，并开启开发者模式或使用有建链权限的账户：

```sh
git clone -c core.symlinks=true https://github.com/ethaxon/amagi.git
```

已有检出中的文本占位文件不会因更改配置自动变成链接；保留本地修改，再重新检出。开发中用 `just check-docs-worktree`，准备交付时用 `just check-docs` 同时检查 Git 索引的链接模式和目标。检查不会改写文件或暂存内容。

[English](../../CONTRIBUTING.md) | [中文](CONTRIBUTING.md)
