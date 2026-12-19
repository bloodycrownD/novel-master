---
date: 2026-12-19
title: 密钥存储重写（secret 表 + 密钥管理器）、服务商密钥可显示、拉取模型名单不再缓存
tags: [core, mobile, desktop, 密钥, secret, 迁移, 服务商, 模型拉取]
status: 业务代码已分四笔提交未推送；测试按约定留到最后统一处理
---

# 密钥存储重写、服务商密钥可显示、拉取模型名单不再缓存

承接 `20261215-project-workspace-vfs-interfaces.md` 与服务商管理器重写那一轮。

## user

- 本地存密钥没必要上 sksp 那一套，简单的本地加密就够；加密先保留，只是把它从「密钥存储」改成一种加密逻辑。
- 环境变量覆盖密钥那一层删掉。
- 保存后的密钥要能查看。
- SecretStore 不好用，重写成仓储的形状；之前有表就看看表合不合理，而不是直接复用。
- 不测试，等负责人认为一个阶段完成后才统一测试。
- 模型建议（suggestionManager）：先问它是什么，再问有没有底表；判断是「没必要单独一张表，但也不该放进键值存储」；随后确认它只是远程拉取的缓存、页面每次都是实时拉取，缓存没用还可能出错，直接删掉。

## assistant

### 最终形态

- 密钥存在主库 `secret` 表（ref、ciphertext、algo、updated_at_ms），`SecretRepository` 只管这张表，`SecretCipher` 是平台加密端口，`SecretManager`（行 `secretManager`，登记在两端可见的 CoreRows）对外四个方法：`queryByRefs`、`queryByRef`、`insertByRef`、`deleteByRefs`。
- 四个平台包 `sksp-*` 只留加密零件；包名没改。
- 服务商密钥、MCP 令牌与请求头、搜索与云同步密钥全部走密钥管理器；服务商的增删改不再自己撤回密钥，靠同一个事务。
- 备份与导入改到新表；导入旧版本导出的备份时先补建 `secret` 表。
- `secret-v1` 迁移（版本 27）：旧表逐行解密再按新方式写入；一条都解不开就中止并保留旧表。
- `ProviderService.queryApiKey` + 两端「显示」按钮（带确认）。
- 拉取模型：`ProviderModelService.fetch` 直接返回名单，返回类型改为可被取消的结果；`suggestList`、模型建议的管理器 / 仓储 / 缓存形状、桌面的读缓存通道全部删除；迁移里顺手清掉键值表里 `nm-model-suggestions` 的行。

### 过程里值得记的

- MCP 的配置存在键值存储里，键值存储的行不在事务范围名单，配置和密钥进不了同一个事务；按「失败时留下的状态最不坏」排顺序。键值存储事务化留待排期。
- `Transactional.scoped(conn)` 改成返回按行名取的范围容器，按类取的口删除。
- 演练迁移时发现：造旧库不能只改 `user_version`，还要把 `schema_migrations` 里对应的记录删掉，否则迁移被当作已执行而跳过。

### 没做与待办

- 测试没跑没改：测试代码还引用旧名字（`compositeSecretStore`、`driver/sksp`、`suggestList` 等）。
- 没有在真实应用里跑：数据迁移、密钥读写、「显示」按钮、拉取模型都要负责人实跑；演练用的是手造的旧库和假的加密零件，不是真机上的旧库文件。
