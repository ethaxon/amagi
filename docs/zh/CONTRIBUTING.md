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

本地 API 默认使用 `dev/amagi.config.local.toml`。使用本地 Dex 演示账号 `amagi/amagi` 登录 Dashboard；首次同步前请先创建普通库。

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

## 编辑文档

根目录保留英文 README、贡献指南和变更日志，`docs/en/` 下的同名入口是真实相对软链接。中文版本和两种语言的编号主题文档直接在各自语言目录编辑。新增页面时补齐对应语言、双向链接和概览索引。链接以源文件所在目录为基准。

Windows 需要支持符号链接的文件系统，并开启开发者模式或使用有建链权限的账户：

```sh
git clone -c core.symlinks=true https://github.com/ethaxon/amagi.git
```

已有检出中的文本占位文件不会因更改配置自动变成链接；保留本地修改，再重新检出。开发中用 `just check-docs-worktree`，准备交付时用 `just check-docs` 同时检查 Git 索引的链接模式和目标。检查不会改写文件或暂存内容。

[English](../../CONTRIBUTING.md) | [中文](CONTRIBUTING.md)
