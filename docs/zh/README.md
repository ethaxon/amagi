<img src="../../assets/icons/cel/icon-1024.png" width="400" height="400" alt="amagi" align="right" />
<div align="center">

# Amagi

>
> — **𝓣𝓱𝓮 𝓔𝔁𝓬𝓮𝓹𝓽𝓲𝓸𝓷𝓪𝓵 𝓑𝓸𝓸𝓴𝓶𝓪𝓻𝓴-𝓜𝓪𝓷𝓪𝓰𝓲𝓷𝓰 𝓜𝓪𝓲𝓭 𝓐𝓷𝓭𝓻𝓸𝓲𝓭-**
>

<!-- placeholder for badges -->

</div>

## 简介

Amagi 是一个自托管的书签控制平面（bookmark control plane）。

与传统书签同步工具不同，Amagi 将书签库统一托管在云端，并按设备与浏览器配置，通过显式规则将所需子树投影到各个浏览器中。

> **状态：早期原型**
>
> Amagi 仍处于早期开发阶段，尚未达到生产可用状态。API、数据库 schema、配置、浏览器扩展打包方式与同步协议均可能发生变化。

---

[English](../../README.md) | [中文](README.md)

## 核心特性

- **云端统一书签库**：跨设备集中管理书签、文件夹、分隔符以及标签、备注、星标与阅读状态。
- **规则驱动投影**：通过目标匹配与有序 `include` / `exclude` / `readonly` 规则为不同设备或浏览器生成独立书签投影，而非在所有终端镜像同一棵树。
- **显式预览与确认同步**：同步前先预览新增、修改、删除与冲突，经用户确认后再写入浏览器，并提供映射重建、预览历史与冲突处理中心。
- **HTML 与指定子树传输**：支持按指定位置与排除子树导入导出 Netscape 书签 HTML，桌面扩展支持浏览器原生子树双向传输。支持预览并导入 Raindrop、Pinboard 与 Pocket 导出文件。
- **服务端搜索与审计活动流**：基于 PostgreSQL FTS 支持多条件检索（关键词、标签、星标及显式解锁后的私密库），并记录 owner-scoped 审计活动流。
- **WebAuthn 二次解锁的私密库隔离**：私密书签库（Vault）默认与普通树、常规搜索、HTML 传输及同步流严格隔离，仅在限时可撤销的 WebAuthn Passkey 解锁会话内可访问。
- **自托管与 OIDC 认证**：自主部署服务端（支持可配置 CORS），并接入一个或多个自有 OIDC 身份提供方。

## 平台支持

- **Dashboard Web UI**：在任意现代浏览器中管理书签库、同步配置、规则与 HTML 导入导出。
- **浏览器扩展**：支持桌面端 Chromium（Chrome / Edge）与 Firefox（WebExtension）。
- **Safari 与移动端**：作为降级能力目标，优先通过 Web 端与 HTML 交换提供支持，不承诺原生书签树完整双向同步。

## 自托管

使用 Docker Compose 运行 API、Dashboard 和 PostgreSQL 19。参阅[自托管部署指南](010-DEPLOYMENT.md)配置 HTTPS、OIDC 和备份。

## 文档

完整的产品架构、领域模型、数据库、API、同步协议、Web UI 与安全设计文档位于 `docs/zh/` 与 `docs/en/`。

建议从[产品与架构概览](000-OVERVIEW.md)开始阅读，其中包含全部主题文档索引。

## 参与贡献与变更记录

- 本地开发初始化、常用命令与文档维护约定：见[贡献指南](CONTRIBUTING.md)
- 版本与变更记录：见[变更日志](CHANGELOG.md)

## 许可证

本项目基于 [MPL-2.0](../../LICENSE.md) 许可证开源。

## 命名

项目名 `amagi` 取自《我是星际国家的恶德领主！》中的国家管理女仆机器人“天城”。

在本项目中，Amagi 承担书签状态、同步投影、设备协调、授权与审计控制平面的职责。

---

[English](../../README.md) | [中文](README.md)
