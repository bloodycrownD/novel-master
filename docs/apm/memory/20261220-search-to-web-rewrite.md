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

## user

「移除回落，对我们没有意义。web_site 应该有 displayName 字段，id 应该类似 MCP 那种 uk id。preset 那列干嘛的？表示内置服务？sort_order 没用了，既然没有回落链就不需要顺序。executor 不需要这个字段，duckduckgo 也只是一个模版，只不过是我们内置的模版。auth_type 感觉可以参考 MCP，支持 oauth2，正好基建都能复用？secret_ref 改成 json 字段吧，和 MCP 相似。input_json 没必要，现在都是直接透传的，让 agent 自己处理，我们就是把 param 转换成 get 请求的参数或者 post 的 body。output_json 也不要，agent 自己直接读取。路径命名写成 website，写全名，web 容易以为是网络包，其他 service manager 也一样。工具壳正常放 tool 下的 website。智能体工具名单里的旧名字：同样不迁移。你看看还有问题吗？」

## assistant

- 收下的：回落去掉；加 `display_name`；id 用 MCP 那种用户起的唯一编号；去掉 `sort_order`、`executor`、`input_json`、`output_json`；鉴权方式留 `none` / `apiKey` / `oauth`；密钥引用挪进 JSON 列；域路径一律 `website`；工具壳放 `tool/website/`；旧工具名不迁。
- 核实：全仓现有代码里没有任何 `website` 标识符，命名不会撞。
- 我提回去的问题：DuckDuckGo 返回的是整页 HTML，纯模板只会把网页原文丢给模型（会超 50KB 落盘），和「它只是一个模板」有出入；内置站点还要不要「不可删、可恢复默认」（`preset` 列）——建议不要，内置就是首次种进表的普通行；MCP 的 bearer 其实是 `secret_ref` 列、JSON 列里放的是 OAuth 状态，长期密钥建议仍加密放密钥表、JSON 里只放引用；OAuth 管理器现在绑在 MCP 的行和协议仓储上，复用要先把它抽成「带地址和 OAuth 状态的宿主」；参数透传后模型怎么知道站点收哪些参数（靠模板里的 `paramHint` 进工具描述）；工具对模型暴露的名字是 `web` 还是 `website`。
- 没有动代码。

## user

「DuckDuckGo：既然是内置的，说明 id 都是固定的一个，我们直接走 duckduckgo，根本不用看模版，也不用改 schema。密钥听你的，和 MCP 一样就行。OAuth 我觉得应该先拆，事实上 OAuth 本来就应该在 infra 层，而不是绑定 MCP。工具名叫 website 吧，统一。没有能跑的站点时摘掉工具：是的。」

## assistant

阶段一（OAuth 拆离 MCP）已做完并提交，阶段二（website 域）还没开始。

- 落位：网络步骤在 `internal/infra/oauth/`（端口 `OAuthClientPort` + `SdkOAuthClient`）；流程编排在 `internal/domain/manager/oauth/oauth.manager.ts`（`OauthManager`，行名 `oauthManager`），只认同文件里的 `OAuthHost` 接口（地址、当前状态、写回状态的办法）。宿主接口不能单独放 `*.port.ts`——架构守卫规定端口文件只许在 `repo/<功能>/port` 与 `service/<功能>/port` 下。
- 行名规则：管理器行名 = 类名首字母小写，`OAuthManager` 会被要求叫 `oAuthManager`，所以类名写成 `OauthManager`。
- 数据形状挪到 `api/model/oauth`（`OAuthState` / `OAuthCallback`，只有类型，运行时导出为空，快照是 `[]`）。
- MCP 侧：`McpManager.oauthHost(serverId)` 包宿主；MCP 自己的 OAuth 管理器删除；协议仓储只剩工具请求；密钥引用种类去掉 oauth。
- 新增 `OauthManager.accessToken(host)`：没授权给 null，过期用刷新令牌换新并写回；换到令牌时记 `expiresAtMs`。这个方法目前没有调用方，是给 website 用的，没有冒烟。
- 测试现状（对照过改动前的提交）：`test/package-exports`、`test/architecture`、`test/registry`、`test/mcp` 在改动前就是红的（之前 MCP 重写后测试没跟上）；这次改动后 architecture 从 18 红降到 16 红，package-exports 的失败项与改动前相同，`model/oauth` 快照通过。测试欠账仍然在。
- 还发现一个事实：MCP 取数现在根本没用 OAuth 令牌，infra 的 MCP 客户端只带 bearer 令牌；OAuth 在 MCP 里只做到「授权并把令牌存下来」。

## user

「不用管测试哈，另外已经跑了一部分了」；「异步 agent，我还有事让你干」；「website 对应的 manager 呢？怎么只看到 tool/website」；「（指 deleteByParams）website 又不是只有 secret，不还有 oauth 吗？这种删除会出问题吧，比如压根没 secret ref」；「（指改编号里九个参数的 new WebsiteSite）这个构造不觉得很蠢吗？不一样的就三个字段，还不如 clone 然后重新 set」；「setApiKey / clearApiKey 是专门给 apikey 模式用的吗？」；「（指请求管理器里替换占位符的两个函数）什么占位符？没有占位符啊，你看没看 mobile 的 UI？现在的操作逻辑哪里来的占位符？都是直接设置 header / bearer 的」。

## assistant

阶段二（website 域）全部做完并提交。

- 核心包：表 `web_site`（编号、显示名、说明、启停、鉴权方式、JSON 配置、请求模板）；迁移 `website-v1` 空表种入 7 个出厂站点，不碰旧 KKV；登记进备份表。模型 / 仓储 / 校验 / 服务 / 管理器各归 `website` 目录，管理器在 `internal/domain/manager/website/`（配置、请求执行、DuckDuckGo 三个），`tool/website/` 下只有工具壳。
- 负责人指出后改掉的三处：① 删除与改编号按行上登记的密钥引用处理，不按约定名推算（OAuth 状态在行上，随行删除）；② `McpServer` / `WebsiteSite` 加 `with(changes)`，改编号不再九个参数原样抄；③ `setApiKey` / `clearApiKey` 只对 apiKey 鉴权生效。
- 占位符是子代理从旧出厂模板里搬过来的内部写法（`{{apiKey}}`），界面从来没有这个概念，我验收时没看出来。已整个拿掉：站点配置加 `apiKeyHeader`（缺省 `Authorization: Bearer`，给了头名就放原始密钥），oauth 固定 `Authorization: Bearer`，请求模板里出现 `{{...}}` 即不合法，curl 导入改为摘掉鉴权头并报告密钥所在头名。
- 桌面端、手机端都迁完：手机端按规范放 `apps/mobile/src/api/website/website.service.ts`，页面不直接取核心包。
- 验证：三端类型检查零错误、核心包构建通过、门禁全绿（tmp-rule 与 branch 的基线按搬动的代码重建过）。测试按负责人的要求没管，仍然欠着。整条链路（建表、种入、发请求、OAuth）没有真机或集成验证。
- 教训：验收子代理的产出时要对照界面真实的操作逻辑，不能只看它是否自洽；`{{xxx}}` 这类「内部表示」不该顺手升格成对外契约。

## user

「（指 resolveAuthHeader 的 label 参数）这个 label 是什么？」→ 答复后：「移除吧，另外 website.manager.ts 拆成三份吧：website.manager / website-oauth.manager / website-apikey.manager，感觉当前逻辑有点过于集中」。

## assistant

- `label` 是显示名（为空退编号）只用于报错文案，是调用方算好又传进去的「自己查得到的事实」；已去参，方法内自算。
- website 管理器拆三份：`website.manager`（行读写、DTO、换编号、恢复出厂）、`website-oauth.manager`（`WebsiteOauthManager`：OAuth 宿主 + 授权状态读改写）、`website-api-key.manager`（`WebsiteApiKeyManager`：写 / 清密钥），三行登记；`WebsiteSiteValidator` 新增 `siteNotFound` / `apiKeyNotApplicable` 统一报错。
- 文件名按门禁需写 `website-api-key.manager.ts`（「apikey」拆词后不出现在导出里会被 file-export-name 拦）。
- 已提交；三端类型检查、核心构建与全部门禁通过。
- 踩坑记：Bash 工具里过长的 heredoc 会被截断，长脚本改用 Write 工具落盘再跑。

## user

「（renameById 里清旧密钥）为啥不判断授权类型？确定是 apikey 才处理呢？现在这种报错也不准吧？或者说不应该报错？」→「其他方法有类似问题吗？」

## assistant

- 立不变量：行上凭证只属于它的鉴权方式（apiKeyRef / 密钥表只在 apiKey；oauth 状态只在 oauth）。抽出 `configForAuth(authType, config)` 与 `leavingApiKeyRef(current, next, config)`，在 updateByParams、renameById 两个分支、restorePreset 里统一按新鉴权方式重算配置；切走 apiKey 同事务删密钥，切走 oauth 写掉授权状态；insert 拒绝带凭证的行。写 / 清密钥对非 apiKey 站点仍报错（调用方用错）。
- 全量验证通过并提交。
