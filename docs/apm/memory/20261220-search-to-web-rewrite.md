---
date: 2026-12-20
topic: search 域重写与改名 web（设计讨论，未动手）
tags: [search, web, 建表, 域重写, 工具]
---

## user

（指 `packages/core/src/api/service/search`）「看下 search 对应的 service 和 manager，问题非常大，search 的 manager 没有建对应的包，都在 tool 下面。另外 search 竟没有自己的 schema 底表？纯 KKV？这可不行，必须是要重写的，就和 MCP 差不多。重写之前我有个想更改的设计，我想把 search 工具这个名字改成 web 工具，因为实际这个 search 工具更像一个 web 请求 token 托管工具，方便 agent 使用，并不是只能用来搜索。虽然现在只内置搜索引擎了。我还是希望更通用些，你看看这个思路，看能不能理解」。

## assistant

- 现状核实（子代理探查）：管理器在 `internal/domain/manager/tool/search/`（配置、工具、分发、DuckDuckGo、模板引擎共 5 个文件），没有仓储、没有表、没有自己的包。数据是 `kkv_entry` 里模块 `nm-search` 的 5 个键（`enabledEngines` / `engineOrderV2` / `customEngines` / `presetOverrides` / `engineBaseUrls`），密钥在 `secret` 表、引用 `search/{engineId}/apiKey`。预置模板 6 份写在代码里。服务 12 个方法纯转调；`SearchPartsService` 两个方法纯转调（和刚合并掉的智能排序零件服务同款）。
- 工具现状：工具名 `search`，入参 `{engine?, params?}`，搜索词靠 `q`/`query`/`search_query` 猜；出参靠「找最长的对象数组」猜；DuckDuckGo 是分发里写死的 HTML 抓取分支；给模型的描述是 TS 里写死的中文；没有可用引擎时工具会从本回合工具名单里摘掉。
- 我对改名思路的理解：站点的本质是「带密钥托管的 HTTP 请求模板 + 启停与排序 + 失败顺位回落」，名字该跟职责走，叫 web。真正只属于搜索的是四处：入参约定、出参约定、DuckDuckGo 分支、以及「搜索引擎之间可互换所以能顺位回落」这个语义——通用的网页站点之间不互换，回落链不能原样带过去。
- 提议的形状：域叫 `web`，表 `web_site`（身份、启停、排序、鉴权方式、请求模板、入参声明、出参映射都在行上），密钥留 `secret` 表；工具改名 `web`，各站点自己声明入参与出参映射，替掉两处猜；顺位回落只保留在声明为「同类可互换」的站点之间。
- 等负责人拍板的四件事：工具是一件（站点 + 参数）还是每站点一件；回落链留不留；DuckDuckGo 怎么归；旧的 KKV 数据迁不迁（MCP 那次是不迁）。
- 没有动代码。

## user

「1 一个 web 工具，参考 MCP；2 回落链是什么？；3 单独实现一个 DuckDuckGo Manager，作为内置 web site 执行引擎；4 也不迁移。先给我 schema 看看，包括 repo service manager table 的 /plan」。

## assistant

- 给了方案（未动代码）：表 `web_site`（预置标记、执行器、鉴权方式、密钥引用、请求模板、入参声明、出参映射各一列）；仓储 `internal/domain/repository/web/`；管理器 `internal/domain/manager/web/`（配置管理器、请求执行管理器、DuckDuckGo 管理器）；服务 `api/service/web/`（零件服务并进去）；手机端按规范放 `apps/mobile/src/api/web/web.service.ts`。
- 工具名 `web`，入参 `{ site, params }`，站点必填——回落链去掉（它指「一个站点失败就按顺序换下一个」，只在互相可替换的搜索站点间成立）。
- 提醒过：旧模板注释里写过，出参映射（resultPath / fieldMap）当年被拿掉换成了「找最长对象数组」的猜法；通用网页站点上猜法不成立，所以方案里把声明式的映射加回来。
- 等负责人看 schema 后再动手。
