# 变更日志

本文件记录项目的重要变更，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本编号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]

### 新增

- 扩展 Popup 在最后一次活动后五分钟内可恢复允许保留的页面、未提交输入、勾选和滚动位置。进入私密区会丢弃已离开页面的草稿。重新加载页面后需再次解锁私密库。

### 变更

- OIDC `user-info` 响应在顶层返回 SecurityDept 主体字段，扩展按服务器、登录来源和主体隔离草稿。

- 库、文件夹、保险库和同步配置有了自己的地址，例如 `/libraries/{libraryId}/{folderId}` 和 `/sync/{profileId}`。以查询参数指定它们的旧地址会打开第一个。
- 导入导出、新建库和新建同步配置从对话框改为独立页面。
- 页面按控件作用的对象分组排布：宽页面并排分栏，窄页面把次要信息移到标题下方。
- 时刻、日历日期和时长改用 Temporal。浏览器与扩展只在平台没有 Temporal 时加载随包分发的 polyfill。
- 登录在 user-info 上以 `spoke` 登记当前接入端。浏览器把该接入端的本地 id 存在 `amagi.spoke.<clientApp>`。

## [0.1.0-alpha.1] - 2026-12-01

### 新增

- Dashboard 与扩展共用库工作区，包含树、列表和 inspector，以及拖拽、撤销、批量编辑、库生命周期、重复项清理和两阶段 Netscape HTML 导入导出。
- 书签备注、标签、星标和阅读状态，以及服务端搜索。Vault 未解锁时，结果不包含私密内容。
- Dashboard 快速捕获，含 PWA 分享目标和 Bookmarklet；扩展可保存当前页、链接或已打开的标签页，并检查重复 URL。
- 可选的页面信息与本服光栅 Favicon 补全，带 SSRF 防护。不补全 Vault 书签，也不保存网页正文。
- 手动同步，包含目标与投影规则、投影模拟、映射重建、只读定时扫描和角标，以及冲突处理：对齐服务端、隔离副本、排除目录或清理陈旧映射。扩展可双向传输指定的浏览器子树。Dashboard 只处理云端树和 HTML。
- 私密库（Vault）使用 WebAuthn Passkey 解锁。添加或删除 Passkey 需要二次确认。解锁会话会过期，也可以立即锁定。
- 英文和简体中文、明暗主题、列表密度，以及命令面板。
- 设备、浏览器客户端、冲突，以及审计活动流。
- Raindrop、Pinboard 和 Pocket 导入。
- API 与 Dashboard 的自托管镜像。API 对外服务前会完成 PostgreSQL 19 迁移并按 RLS 隔离。扩展对每个 HTTPS 主机单独申请权限。

[English](../../CHANGELOG.md) | [中文](CHANGELOG.md)
