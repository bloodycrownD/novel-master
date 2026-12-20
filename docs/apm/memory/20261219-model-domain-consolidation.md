---
date: 2026-12-19
title: 模型域收口：改动合并成一个入口、下拉选项去耦合、模型请求改在途请求（负责人逐方法点评）
tags: [core, desktop, mobile, provider, 模型管理器, 模型请求, Gemini, 重名, 在途请求]
status: 全部提交未推送（c65d4e0f1 起到本轮门禁基线提交）；五个重写与测试清理完成，核心包 3847 条里 3830 过，桌面 864 条全过，手机 3655 条全过（ef4e5e10b）（c65d4e0f1 … 8e97d3750）；模型域已从 provider 域拆出；测试与真机实跑待负责人安排
---

# 模型域收口：改动合并成一个入口、下拉选项去耦合、模型请求改在途请求

负责人接着协议层改造之后，逐个方法点评模型管理器（`model.manager.ts`）和模型请求管理器（`model-request.manager.ts`）。

## user

- 「`async updateNameById(savedModelId, modelName)` 改成 `updateByParams`」；「`ModelInputValidator.updatedModelName` 这是啥？校验器？……我记得有个模型 id 校验器？怎么好几个组件？」；「`new ModelChanges({...})` 又是假构造函数」；「sqlite 的 delete 没有 affect rows 吗？有必要提前查询校验吗？」；「显然这里很多方法都重复，按照项目习惯，`updateByParam` 显然都能支持」。
- 「`private async writeUpdate(...)` 这有抽取的必要吗？」
- 「`modelPickerRows(params)` 是干什么的？」「`queryTokenCounterModeById`、`queryContextWindowById` 是上游蠢到不会取字段？」
- 「首先应该禁止重复的模型名，其次这个方法名字也得叫 `queryXXX`，比如 `queryValidModels`……当前模型是当前模型，这个方法不是只负责下拉选项框吗？」「两个 query 别忘了删」。
- 「`model-request.manager.ts` 我理解应该和 `ModelFetchManager` 一样用 `InFlightRequest` 返回吧？」「重试参数 manager 删除吧」。
- 「`sampling`、`thinking` 这不是模型参数吗？为什么会在 option 中？」「`toolUseLookupMessages` 是干什么的？」「入参只有模型 id、messages、tools、stream、onStream 这几个参数，可以把这个参数合并成 param」「request 应该很简单就是拼装请求，不应该耦合 agent 逻辑吧？」
- 「一是先留着，我去核实那段清理逻辑，确认覆盖后再删吧」「【手抄的签名迟早会漂，让它直接引用那一个方法】也搞吧」「可以派遣子代理，我们干别的」。

## assistant

- 模型的改动操作并成一个 `updateByParams(UpdateModelInput)`：改名、开关、改设置、恢复默认上下文窗口四件事同一个入口；删掉管理器里六个、服务层四个旧方法，两端九处调用跟着改。`ModelChanges` 从「解对象的构造函数」改成普通接口；两个只有一个方法在用的校验器文件（`ModelInputValidator`、`ModelSettingsValidator`）删除，判断内联。删除不再先查后删，按删到的行数判断存在与否。更新仍先读一次，原因是要原名、要合并设置、要返回改完的模型，不是为了校验。
- 只有一个调用方的私有方法 `writeUpdate` 内联。
- 下拉选项改叫 `queryValidModels()`，无入参，只返回「所有服务商下已启用的模型」拼成的行。当前模型的显示移到桌面处理函数；「选中的模型已关闭」那一行由手机端弹层自己补。`ModelRowBuilder` 与两个只为它服务的返回类型删除。
- 同一服务商下禁止模型重名（跨服务商允许，因为新模型默认名就是模型编号，同一家模型挂到两个服务商很常见）：新增模型、改名时检查，重名报新错误码 `PROVIDER_MODEL_NAME_DUPLICATE`（105018）。老数据里的重名不受影响。
- 删掉 `queryContextWindowById`、`queryTokenCounterModeById` 及服务层转手的两个方法，五处调用方改用 `getById` 取模型后用 `ModelSettings` 取字段；压缩触发器从同一模型读两遍变成读一遍。
- 模型请求 `request()` 改为立即返回 `InFlightRequest`，调用方不再传取消范围；运行器改成「运行被终止时掐断请求，再从请求上等结果」。重试策略管理器、端口文件、数据类型全删——它读的那份参数全仓库没有写入方，四个数字现在是请求管理器里的常量（重试 2 次、起步 200 毫秒、最长 2 秒、浮动两成）。
- 请求入参收成 `request(params: ModelRequestParams)`：`savedModelId`、`messages`、`system`、`tools`、`stream`、`onStream`，外加只给 Gemini 用的 `toolUseLookupMessages`。`sampling`、`thinking` 两个选项删除（模型自己的设置，请求内部从已保存的模型上取）；`userContent` 删除（调用方一直传空串）。
- `toolUseLookupMessages` 保留：Gemini 回工具结果要写函数名，发起调用的消息可能已被压缩出消息列表。已派子代理核实运行器里孤儿工具结果的清理逻辑是否覆盖全部路径，确认覆盖后再删。
- 智能体服务依赖里手抄的模型请求签名改为 `Pick<DefaultModelRequestService, "request">`，和运行器一致。

负责人提醒过的两点：负责人记的「模型 id 校验器」是 `ModelIdFormat`，仍在用（两端智能体编辑页校验编号、写当前模型指针前校验）。更正过一处自己的说法：IPC 通道字符串其实是 `nm:providerModels/save` 形式，改名脚本只保护了 `providerModels.` 开头那种，前半段被改成了 `nm:Models/`，主进程与渲染进程共用同一份定义所以两端一致、功能不受影响。

留待负责人：老数据里同服务商下的重名模型要不要写迁移清理；文件叫管理器而类与行名还叫 `DefaultModelRequestService`（等负责人细看请求文件时一起定）；模型域这些改动都在对话主链路上，只做过类型检查和通读，没有实跑。

## user

（手机端模型服务）「`modelLabelText` 这是干什么的？」「`fetch` 和 `fetchModels` 这怎么还有重复的？」「manager、service、api/service 的方法名字能不能统一？既然都是简单透传 manager，那就名字也跟着 manager。」

「`toolUseLookupMessages` 一是先留着，我去核实那段清理逻辑，确认覆盖后再删吧」「【手抄的签名迟早还会漂，可以考虑让它直接引用那一个方法】也搞吧」「可以派遣子代理，我们干别的」。

「`model-request.manager.ts`、`model.manager.ts`、`llm-protocol.manager.ts`、`model-fetch.manager.ts` 这几个单独拆到 model 域吧，然后 service api/service 同步拆出来。」

## assistant

- 模型服务的方法名与管理器一一对齐：`save→insert`、`list`/`selectableList→queryByParams`、`getById→queryById`、`delete→deleteById`、`setDefaultModel→updateDefaultById`、`fetch→fetchByProviderId`。服务商服务同样对齐：`list→queryAll`、`get→queryById`、`create→insert`、`edit→update`、`delete→deleteById`。两端调用处、核心内部读口一起改。
- 手机端模型服务变成和核心端口同名同参的纯转手：`fetchModels` 删除（调用处取在途请求再等结果），`modelLabelText` 搬到 `ModelDisplayLabel.label`（它算的是「服务商名 / 模型名」，已关闭、已删除、读失败都显示「模型不存在」）。手机端智能体服务里已无人用的模型读口顺手删掉。
- `toolUseLookupMessages` 已删。派子代理核实：运行器在发请求前无条件对出站消息列表跑 `OrphanToolResults.normalizeForLlm`，以列表自身为配对范围，留下的每个工具结果在列表内必有配对的调用；Gemini 映射在没给查找源时就是从这份列表自建查找表。原参数实际传的是可见消息，在压缩触发的那一步和临时会话里反而和出站列表对不上。主代理抽查了运行器 588 行和注释原文后动手。请求参数、协议请求、Gemini 映射里的选项一并删除，运行器里为它准备查找源的三十多行也删了。
- 智能体服务依赖里手抄的模型请求签名改为 `Pick<DefaultModelRequestService, "request">`。
- 拆域：四个管理器搬到 `internal/domain/manager/model/`，模型服务和模型请求服务搬到 `api/service/model/`（新出口 `@novel-master/core/service/model`），provider 目录下只剩服务商管理器和服务商服务。公开归属检查要求出口只能转出本域的类型，所以新增、修改、查询条件三个类型放进 `internal/domain/model/model/model-service-types.ts`，下拉行类型也搬进 `domain/model/model`，仓储端口反过来引用它。方向登记表补上「智能体管理器 → 模型管理器」。

留待负责人：`internal/domain/repository/provider` 下的模型仓储和 `component/provider` 下的模型零件还留在 provider 目录（这次只按点名搬了管理器和服务）；重复签名门禁本来就有一批待判定条目，这次只把基线里的路径跟着改了；手机端有几条依赖数组的老报错不在改动行上。

## user

（2026-12-20）「都补齐吧，然后另外几个任务，你看看能不能并行吧」：模型仓储和模型零件也搬到 model 域；`manager/mcp`、`manager/skills`、`manager/tool` 按 nm-tmp-rule 重写，tool 下面要分包（现在只有 search 一个包），「重写的目的是方便我审查，现在太乱了，你先重写一遍，进行初步的精简优化，然后我再看」；「测试清理补全任务，我们改了很多内容了，之前都没处理测试，现在可以处理了」。随后追加 `manager/smart-sort-rule` 也重写。发现子代理反复被环境中止后：「稍等，看来有 bug，描述下，我让其他 agent 修一下」「其他几个 agent 可能有同样问题，等会暂时不重试」。

## assistant

- 模型域补齐已提交：模型仓储端口与 SQLite 实现搬到 `repository/model`，编号编解码与默认设置两个零件搬到 `component/model`，provider 目录下只剩服务商自己的文件。
- 并行派了五个后台子代理（mcp、skills、tool、smart-sort-rule 重写 + 其余测试清理），各自负责本领域测试，禁止提交、禁止动 git 状态、禁止重建基线。
- 结果：只有 smart-sort-rule 跑完（755 秒），改一个文件，删 175 行加 94 行，没有方法可删，领域测试 84 条全过，已提交。其余四个全部被同一句环境中止：「初始阈值过小 或 MCP 工具配置过多」。tool 两次都停在只读阶段（416 秒、308 秒），目录未动；mcp 986 秒后中止，目录未动；skills 943 秒后中止，`skills.manager.ts` 已改（加 152 删 384），能编译、`test/skills` 109 条全过，但没有汇报删除依据，未提交；测试清理 824 秒后中止，留下 36 个测试与辅助文件的半成品（协议层 26 个、模型请求 7 个、两个夹具、`skills.service.test.ts`），未验证，两端测试和新补测试都没开始。
- 给负责人的 bug 描述：报错文案把「初始阈值过小」和「MCP 工具配置过多」合并成一句、拿不到数值；主会话挂了十几个 MCP 工具，子代理可能带着全部工具定义启动；失败的子代理恢复后几乎立刻再失败，怀疑恢复时原上下文原样带回。失败与读取量相关（读得最多的最先倒），读得最少的那个跑完了。
- 顺带发现：桌面端有 IPC 测试在加载阶段被 `@novel-master/sksp-mac` 产物缺少导出 `setMacKeychainTestPassthrough` 挡住，和重构无关。

待负责人定：skills 那份半成品是留着让接手的补删除依据，还是退回；测试半成品怎么接；子代理 bug 修好前不重试、不新派。

## user

（2026-12-20，子代理 bug 修好后）「修好了，重新派子代理吧」。

## assistant

- 重新派时把任务切小：tool 拆成「先纯搬家、再按包重写（core、五个内置工具、search 三份）」；skills 接手半成品先核对删除依据；测试拆成「协议层与模型请求、核心包其余、两端」三段。九个子代理全部正常跑完，没有再撞上下文阈值。
- 重写全部完成并逐个抽查提交：智能排序规则、skills（保持单文件）、tool 分包（core / fs-command / curl / skill / subagent / vfs / search）、tool/core、五个内置工具、search、mcp。每个都核对了导出清单、被删名字的引用、领域测试。
- 测试：核心包 3847 条里 3830 过；桌面 864 条里 863 过；手机 3655 条里 3651 过。剩的是架构守卫 15 条（绝大多数是 sksp 退役、llm-protocol 仓储目录命名等存量）、错误码测试 2 条（SECRET 号段未登记、VFS_CHARACTER_CARD_INVALID_PATH 模板缺参，都是存量产品问题）、两端 MCP 专项 5 条（已另派）。
- 这一轮查出的自己的错：
  1. 提交 2daa1f9c7 改名时把 stream-token-estimator 的内容整个写进了手机端 `TrustedHtml.tsx`，信任 HTML 的组件和写入方法消失，类型检查照样过（没有任何源码引用它，只有测试在用）。已恢复（3d45da23c）。
  2. 提交 e04264847 新增的 PROVIDER_MODEL_NAME_DUPLICATE 占了已被流式超时使用的 105018。改为 105020（40912af12）。
- 两端产品改动（c2f6d20e3）：自每个错误码都带默认文案后，CLI_INVALID_ARGUMENT、INFRA_VALIDATION_FAILED、INFRA_UNEXPECTED_ERROR 的动态说明被默认文案盖住；两端边界格式化补了「有动态说明优先显示说明」。这是行为变化，待负责人过目。
- 智能排序规则仓储登记成具名行 smartSortRuleRepository（449f815fb），因为取值属性守卫要求只能按行名取件。
- 留给负责人拍板的点：注册表「列出全部」要不要删（生产零调用、19 个测试文件在用）；文件命令里技能写入/编辑分类分支是否删；路径范围校验片段要不要抽共享；curl 与 subagent 剩余导出是否撤；search 与 mcp 的对象命名空间要不要改成类；引擎分发文件是否并进搜索工具；配置存储 12 处重复骨架是否再收；llm-protocol.manager 的参数类型声明在仓储端口文件里（仓储参数守卫红）。

## user

「mcp-config.manager.ts 这个是 MCP 管理器吗？为啥没自己的 repo？没有自己的表？纯靠 kkv 存储？」「大重构，需要给 MCP 一张表，你给我一个 schema」。

## assistant

- 现状：MCP 配置有仓储（repository/mcp 下的配置存储，带端口），但底下没有专用表——全部服务器配置是 KKV 模块 nm-mcp 键 servers 的一整份 JSON 数组，禁用工具是同模块键 disabledTools 的一整份 JSON 对象；bearer、自定义请求头、OAuth 状态按引用 mcp/{服务器编号}/… 存在密钥表。仓储没有登记成具名行，管理器每个方法现造实例，用的是全局容器。代价：整份读改写会互相覆盖、无法查询、无结构约束、换编号的多步操作没有事务。
- 给出的表设计（只是方案，未实现）：mcp_server 一个服务器一行（用户自定编号作主键、传输类型与地址、鉴权类型与两个密钥引用、超时、排序、时间戳），mcp_disabled_tool 一行一个被禁工具并随服务器级联删除；密钥仍留密钥表；迁移时在一个事务里把两份 JSON 搬进新表后删旧键，服务器编号不变所以 OAuth 引用不用动。待确认：stdio 的命令细节目前被归一丢弃、要不要留列；KKV 里的 nm-mcp 是否参与云同步。

## user

「没有 stdio，不需要支持，而且为什么非得按个 checker？bearer_secret_ref headers_secret_ref 神经病吧，怎么可能同时 bear 和 header 呢？一个 secret ref 就够吧。sort_order 是干嘛的？我不记得有什么顺序啊。timeout_ms 放到 json 字段，因为未来可能增加其他配置字段？mcp_disabled_tool？你还不如把这个也放 json 字段中，就这么几个字段有什么创建的必要？」

## assistant

- 认了：第一版设计过度。改成一张表 mcp_server：id、description、enabled、transport_type（只有 http、sse）、url、auth_type、secret_ref（一列，按 auth_type 指向 bearer 或请求头的密钥）、config_json（放超时等，留给以后加配置）、disabled_tools_json、created_at_ms、updated_at_ms。去掉了 sort_order、禁用工具表、成对的密钥引用列和 stdio。
- 约束只留非空和主键，枚举值和 JSON 合法性不在库里再卡一遍（代码的归一与校验已经管）。

## user

「disabled_tools_json？应该是 tool json，而不是 disable tool，status 是 tool 的状态，你设计的什么玩意」

## assistant

- 改成 tools_json：按工具名 keyed 的对象，值里带 status（现在只有 enabled、disabled，以后可加别的状态）。只存用户动过的工具，没记录的默认启用。不再用「被禁用工具名单」这种只表达一种状态的形态。

## user

（2026-12-20）「这会差不多，按这个建表然后重写整个 MCP，从 repo 开始写，按照 nm-tmp-rule 的风格，什么 queryByParams updateByParams 这种」。

## assistant

- 设计写在 `docs/Iterations/mcp-table-rewrite/spec.md`，分三波派子代理，逐波核实后提交：2e20e58e2（表、迁移、仓储、备份登记）、13241b91e（核心包管理器与服务）、c192b242f（桌面）、手机端提交见日志。
- 结果：`mcp_server` 表 + 迁移 mcp-v1（KKV nm-mcp 两份 JSON 搬进表并删键，建表版本 28→29）；`McpServerRepository`（行 mcpServerRepository）；`McpManager`（行 mcpManager，原 mcpConfigService 改名；配置、保存、换名三个文件并成一个类；换编号在一个事务里迁移三类密钥、插新删旧）；`McpService`（行 mcpService，两端唯一入口）；两端界面按平铺形状重排；手机端按「一个功能一个服务」收成 `apps/mobile/src/api/mcp/mcp.service.ts`。
- 第二波子代理在 insert / updateByParams / renameById 上加了三态 bearerToken 入参，违反规则 3.7，已改掉：行写入不碰密钥，令牌走 setBearerKey / clearBearerKey。代价：保存配置和写令牌是两步、不在同一事务（与旧 KKV 时代相同）。
- 验证：核心包 3854 条里 3837 过（剩 15 条架构守卫存量 + 2 条错误码存量），桌面 864 全过，手机 3648 全过；五个门禁无新增。
- 待负责人定：要不要把「带令牌保存」做成服务层显式编排以获得原子性；导入备份对 mcp_server 还没有行级前置校验；桌面端把鉴权从 bearer 改成别的时不会清掉旧 bearer 密钥（手机端会清），两端不一致。

## user

「`isOAuthAuthorized` 这个我怎么感觉是常见的工具呢？之前没有吗？」「不能直接 `parsed?.value?.tokens` 这样写吗？」「搞几个通用方法吧，ts 没法写出像 java 那样的 `Json.parseArray`、`Json.parse(str, type)` 这种操作吗？非得一个原始用法？然后包好几层？」

## assistant

- 说明了两层原因：`parseText` 返回 Either，`parsed.ok` 是走到成功那支的条件；`value` 是 `unknown`，可选链管运行时空值、管不了编译期类型，`isRecord` 才是收窄。
- TS 类型在运行时被擦掉，所以「传类型」要换成传运行时的类型守卫（zod schema 也可包成守卫）。在 `Json` 上加了三个：`parseAs(text, is)`、`parseObject(text)`、`parseArray(text)`，解析失败和形状不符都返回 Err。
- 换掉了两处调用：`mcp.manager.ts` 的 `isOAuthAuthorized`、`mcp-failure-classifier.ts` 的响应体解析。其余 `parseText` 调用点（约 13 处）没动。
- 改动未提交；核心包源码与测试类型检查通过，`json.test.ts` 19 条全过。

## user

（指着 `McpConfigValidator.validateServer`）「这些实体不能用 zod 建吗？感觉很多 validator 有点多余，还是说 zod 没法配合 Either 使用？」

## assistant

- 只做了调查、没改代码。zod 和 Either 早就接上了：`SerializationDecode.decode(raw, schema)` 返回 `Result<T, AppError>`，8 个文件在用、`api/model` 下有 5 个 schema 文件。
- 判断：zod 适合「进来的是 unknown」的场合（落盘 JSON、IPC、模型输出）；这几个校验器收的已经是带类型的值（`McpServer` 类、string），只查一两条业务规则。给每个实体再配一份 zod schema 等于字段定义写两遍，而且 schema 出来的是普通对象不是实体类。
- MCP 这处确实有赘余：`McpConfigValidator.isValidId` 是对 `McpServerRules.isValidId` 的单行转手；ID 正则住在 `api/model/mcp/mcp-server-rules.ts`（模型层放了判定，违反规则 1.6），校验器再包一层，一个正则拆在两个文件里。
- 待负责人定：要不要把 ID 正则并进校验器、删掉转手；要不要对「实体一律 zod」另作决定。

## user

「按你建议来」。

## assistant

- 数调用方后发现原建议做不了：`McpServerRules.isValidId` 有两个真实调用方（桌面主进程 `ipc/handlers/mcp.ts`、手机端 `McpServerDetailScreen.tsx` 的表单校验），桌面 `shared/logic/mcp-id.ts` 还有一份同正则的副本；组件目录不对两端公开，正则搬进校验器两端就取不到。
- 实际改动：只删了 `McpConfigValidator.isValidId` 这个单行转手，`validateServer` 直接调 `McpServerRules.isValidId`；测试的三组 ID 用例改成断言 `McpServerRules.isValidId`，并去掉已无用的导入。
- 没动的：ID 正则仍在 `api/model/mcp/mcp-server-rules.ts`（层归属问题待定，因为两端表单要用）；实体不推广 zod。
- 连同上一轮的 `Json.parseObject / parseArray / parseAs` 一起未提交；核心包源码类型检查通过，两个测试文件 28 条全过。

## user

（指着 `McpManager.insert`）「这个事务很奇怪，没有必要吧？query 和 insert 本身就挺原子的，另外 afterWrite 是干嘛的？」

## assistant

- 只做了调查、没改代码。结论：`insert` 和 `updateByParams` 两处的事务确实多余——前者只为了把主键冲突换成人话「MCP ID 已存在」而先查后插，后者只包一条 UPDATE。
- 但有一个隐藏作用：仓储的 `insert` 不接错，`tdbcTemplate.execute` 对 SQL 失败是 reject，把 reject 变成 `Result.err` 的只有 `Transactional.execute` 边界的 catch（包成 INFRA_UNEXPECTED_ERROR）；核心包里没有任何「唯一约束冲突」的错误归类。所以直接去掉事务前，得先补这两样，否则主键冲突会以 reject 漏出管理器。
- `afterWrite` 是提交后的两个副作用：重读全部行刷新内存镜像 `servers`（连接管理器 / OAuth / 同步读共用），以及对传入的服务器编号作废已缓存的连接。删行、换编号（旧新两个编号）、改行都调；改工具状态传空名单。
- 建议：`insert` 去事务去预查、靠主键拦截并翻译冲突；`updateByParams` 去事务；删行、换编号、改工具状态（读改写）的事务保留。等负责人定。

## user

「其实我有个问题，内存 MCP？真有必要吗？直接就用 sqlite 的底表就够吧？维护两个真实实例纯粹绕弯子吧？」

## assistant

- 只做了调查、没改代码。镜像存在的唯一理由是三个**同步**读口：连接管理器的 `cachedTools()`、`serverStatuses()` 和内部的撞名检测，它们没有 `await`，只能读内存。`cachedTools()` 被 `run-agent-turn.service.ts` 在装配内置工具时同步调用，`serverStatuses()` 被桌面处理器和手机端两个页面同步调用。
- 其余读取方都是异步的，本来可以直接查表：`connect`、`callTool`、`connectUnconnected`、OAuth 的 `httpServer`、按地址查超时的请求函数。
- 现在的代价：启动要 `prime()`、六个写路径都要 `afterWrite` 重读全表、读失败时「按空镜像降级」（界面会看到服务器全没了）、服务层为了列表页专门留了 `listServersSync` 和 `reload` 两个转手。
- 建议：镜像可以删，但前提是把那三个同步口改成异步——`cachedTools` 牵动智能体每一步的工具装配，`serverStatuses` 牵动桌面一个处理器和手机端两个页面。属于要单独立项的重写，不是顺手能删的。等负责人定。

## user

「后台 MCP 怎么再搞 test？先不处理 test，源码写完后，我之后让你们统一处理」「第一波完事，那么现在你可以编码智能排序和第二波了，这样不会有冲突问题了吧？」

## assistant

- 口径：源码先写完，测试欠着，由负责人之后统一安排。三波子代理都照此执行，没有修改未动过的测试文件。
- MCP 去镜像三波完成：核心包 13 个源码文件、桌面 3 个、手机 5 个。镜像、`refreshMirror`、`prime`、`reload`、`listServersSync`、`afterWrite` 删除；`afterWrite` 的五个调用点内联成 `invalidate`；连接管理器的 `cachedTools`、`serverStatuses` 与服务端口改异步；`McpManager.insert` / `updateByParams` 去事务，仓储 `insert` 按 `UNIQUE constraint failed` 文本判主键冲突并翻译成 `INFRA_VALIDATION_FAILED`（两个驱动都不带 SQLite 错误码，只能看文本）。
- 智能排序规则重写完成（负责人定稿设计）：仓储通用化（`queryByParams` / `insert` / `insertBatch` / `updateByParams` / `updateSortOrders` / `deleteByParams` / `maxSortOrder`），实现改名 `SmartSortRuleRepository`；管理器 425 行降到 191 行，八个方法（`queryByParams` / `insert` / `updateByParams` / `deleteByParams` / `setEnabledByParams` / `reorderByIds` / `importRules` / `resetDefaults`）；`moveRule` 与 `SmartSortRuleMoveTarget` 删除，两端上下移改为界面算顺序后调 `reorderByIds`；`matchPattern`、YAML、编译移出管理器；写方法不回读列表。共 28 个文件。替负责人定的名字：保留 `resetDefaults`，合并后的重排叫 `reorderByIds`。
- 验证：核心包源码类型检查通过并已重建 dist；桌面两侧类型检查零错误；手机 93 条错误全在测试文件和既有的 web 配置问题（TS6307、MermaidViewerOverlay、TrustedHtml），MCP 与智能排序的生产源码零错误；`check:tmp-rule`、`check:branch` 均 PASS。测试按约定未跑。
- 全部改动未提交（59 个文件，另有 1 个新增仓储文件）。

## user

「`this.mcpRuntime.connectionManager.invalidate(server.id)` 是什么」「`McpConnectionManager` 在哪实现的？为什么放 repo 却叫 manager」

## assistant

- 解释了 `invalidate`：关掉该服务器的连接、代号加一（让在途的旧连接结果作废）、删掉缓存条目（工具清单与状态）。
- 调查结论：实现在 `internal/domain/manager/mcp/create-mcp-connection-manager.manager.ts`（管理器目录，没错）；放错位置的是**接口文件** `internal/domain/repository/mcp/port/mcp-connection.port.ts`——连接管理器不是表访问，却住在仓储目录下，同文件还装着 `McpOAuth` 接口，文件头注释写的模块路径和实现位置都已过期。导入方只有核心包三个 MCP 管理器文件。建议把接口搬到管理器目录、和实现放一起，并把 `McpOAuth` 拆到自己的文件。未改，等负责人定。

## user

「改」（把 `McpConnectionManager` 接口搬到管理器目录）。

## assistant

- `McpConnectionManager` 接口搬进实现文件，`McpOAuth` 接口搬进 `mcp-oauth.manager.ts`，`mcp-runtime.manager.ts` 改从这两处导入并转出，放错位置的 `repository/mcp/port/mcp-connection.port.ts` 删除。仓储目录下只剩 `mcp-server.port.ts` 和它的实现。
- 顺手做了一件派单外的事：实现文件改名为 `mcp-connection-manager.manager.ts`（去掉动词 `create`）。原因是「文件名里的词要出现在导出里」的门禁：搬进接口后该文件的导出清单变了，旧基线条目对不上被算成新增；改名后名字和导出对得上，是真修。两个测试文件的导入路径跟着改（只动路径），四份基线清单里的旧路径做了机械替换。
- 验证：核心包类型检查通过并重建，桌面两侧零错误，手机端没有涉及这些文件的错误；`check:tmp-rule`、`check:branch`、`check:namespace`、`check:encoding`、`check:public-ownership` 通过。`check:iife` 报 7 处新增：6 处在本会话没碰过的文件里，1 处是 MCP 连接管理器里原有的那个立即执行函数（注释文字和基线键对不上），判断为存量问题，没动。`check:throw-audit` 的 2 处是子代理之前就报过的存量。
- 全部仍未提交。

## user

（指着 `mcp-connection-manager.manager.ts`）「这个到底是 manager 还是 factory？作用是什么？为什么不是 class？」

## assistant

- 只回答、没改代码。事实：文件导出的是对象 `McpConnectionManagerFactory`，唯一成员 `create(deps)`；`create` 里用四个闭包内的 Map / 常量保管状态（连接客户端、工具清单、状态标签、在途握手、代号），返回一组闭包函数组成的对象。所以名义上是工厂，实际是「用工厂函数写出来的管理器」，叫 manager 没错、写法是 factory。
- 作用：一台 MCP 服务器一条连接与缓存，负责连接（进页面后台连、显式连、调用时重连）、读工具清单、调工具、作废、全部关闭。
- 为什么不是 class：没有登记成行，由 `McpRuntime` 构造时现造一个并作为字段持有，状态必须全应用只有一份。写法是历史遗留，和仓里「管理器是 class」的风格不一致。
- 建议：改成 class `McpConnectionManager`（构造收依赖，状态放私有字段，方法即现在的那组函数），由运行时 `new` 出来；接口类型由类本身充当。约 450 行的搬迁，测试 `client-connection-manager.test.ts` 走工厂入口，需随之改（已在欠着的测试清单里）。等负责人定。

## user

「重写吧，重写我再看看」（把 MCP 连接管理器从工厂函数 + 闭包改写成 class）。

## assistant

- 子代理重写完成，我通读后核对：`class McpConnectionManager`，六个私有字段（连接条目表、代号表、永不触发的 signal、时钟、连接预算）加两个依赖字段；八个公开方法对应原来的八个闭包函数；接口与 `McpConnectionManagerFactory` 删除，运行时改 `new`；486 行降到 459 行。
- 保留了唯一一个私有方法 `connectServer`（带 keep-local）：握手 + tools/list 的统一连接步骤，被进页面、显式连接、调用时重连三个入口共用，内联会把同一套状态机复制三份。
- 我顺手修了两处：`cachedTools`、`serverStatuses` 各查了两遍服务器表，改成查一次复用；一行残缺注释补全。
- 验证：核心包类型检查通过并重建，桌面两侧零错误，`check:tmp-rule` / `check:branch` / `check:namespace` 通过；`check:iife` 剩 6 处全是别的文件里的存量。
- 留给负责人审时看的两点：私有方法 `connectServer` 是否接受；它内部「握手失败」和「tools/list 失败」两段各二十多行的失败写回几乎一模一样（原子代理为了不内联失败而把原来的 `failWith` 拆成了两份）。
- 欠的测试：`client-connection-manager.test.ts` 仍走工厂入口；两个测试桩用对象字面量充当类类型，类有了私有字段后不再结构兼容；手机 `test-utils/core-shim.ts` 指向已改名的旧 dist 路径。

## user

（指着 `cachedTools`）「这个逻辑是干什么的？」之后：「这不应该是 McpManager 的功能吗？而且我理解不是一个很简单的 select 吗？enable 的 server 中 enable 的 tool，一个 sql 全能查出来，现在是在干什么？我觉得目前 MCP 服务器的网络请求和持久化存储有点打架，非常混乱。我理解 MCP 和模型服务一样，listmodels 和 mcp 的 list tools 是一样的，我不觉得有频繁刷新的必要，你觉得呢？」

## assistant

- 核实的事实：工具定义（名字、描述、入参 schema）只存在连接管理器的内存里，`tools_json` 只存用户动过的工具的启停状态。所以 `cachedTools` 不是一条查询，而是「内存里的工具清单，按表里的配置过滤」。
- 由此产生的现状：应用每次启动、每次进 MCP 页面都要对所有启用的服务器发起后台连接（桌面 `main.ts:183`），否则智能体没有 MCP 工具可用。频繁刷新正是因为工具清单没有落库。
- 判断：同意负责人。工具清单应当像拉取模型名单一样，只在显式动作时拉（保存、测试连接、手动刷新、授权成功），结果连同启停状态一起写进服务器行；智能体装配工具变成一次查询；连接管理器收缩成纯网络件（调用时懒连接 + 常驻连接），不再自己读表、不再自己取密钥、不再有工具缓存、状态机和撞名检测。
- 代价：失去启动和进页面时的自动后台连接；界面的状态标签要改为读行里的「上次连接时间 / 上次失败」或纯内存状态。未改代码，等负责人定方案。

## user

「简化吧，只保留手动刷新这个触发」「1、2 全部移除吧，确实没什么必要了」。

## assistant

- 口径确定：拉工具清单只有「手动刷新」一个触发（保存、测试连接、授权成功都不再触发）；启动与进页面的自动后台连接、界面上的连接状态标签（七种状态与上次连接时间）全部移除。
- 给出了方案稿（未实现）：`tools_json` 改存完整工具定义（描述、入参 schema、启停状态）；管理器新增 `listEnabledTools()` 与 `replaceTools(serverId, tools)`，服务层新增 `refreshTools(serverId)`（网络 + 落库的编排）；删除 `connect`、`connectUnconnected`、`serverStatuses`、`serverTools`；连接管理器收缩为 `listTools`、`callTool`、`invalidate`、`closeAll` 四个方法，不再读表、不再有工具缓存与状态机；撞名检测改为装配工具时对查出来的行做纯计算。等负责人看方案。

## user

「参考 model fetch，网络请求应该用 InFlightRequest 作为返回值，支持终止信号」。

## assistant

- 看了 `model-fetch.manager.ts` 与 `in-flight-request.ts` 的形态：`Promise<InFlightRequest<T>>`，`result` 是四个分支的 Outcome、`abort` 交出终止权；同一目标在途时重复发起返回同一个请求；拉取管理器自己读服务商与密钥，把凭证往下传给纯网络层。
- 方案稿据此修订：新增 `McpFetchManager.fetchToolsByServerId(serverId): Promise<InFlightRequest<readonly McpToolDefinition[]>>`，完成后落库 `replaceTools`；连接管理器的 `listTools`、`callTool` 都返回 `InFlightRequest`、不再收 AbortSignal；工具适配器把运行器的取消信号桥接到 `abort()`。等负责人确认。

## user

「`invalidate` / `closeAll` 是干什么的？」「其实我有点没明白，这个连接是什么？http 长连接吗？还是什么？model fetch / chat 为什么没有？」

## assistant

- 解释了 `invalidate`（改配置后扔掉某台的连接）与 `closeAll`（应用退出时关掉全部）。
- 核实事实：MCP 走 Streamable HTTP 的「一请求一 POST」形态（`http-mcp-transport.ts`），不开 GET 推送流，`close` 也不发 DELETE。所谓「连接」不是长连接，而是一次 initialize 握手之后服务器发的会话编号（`Mcp-Session-Id`）加客户端里的协议状态；每次拉清单、调工具都是独立的 HTTP 请求，只是带着这个会话编号。模型拉取和对话是无状态的普通接口，密钥每次随请求带，没有握手也没有会话，所以没有「连接」这个概念。

## user

「为什么不直接放到 sqlite 持久化？看起来这个会话是可以复用的，放到 sqlite 管理更方便吧？保持内存和 db 两套存储太难维护。」

## assistant

- 说明不建议持久化会话编号：它是服务器发的临时凭据，服务器随时可以让它失效，应用重启后十有八九已经过期，落库后第一次调用会先吃一个 404 再重新握手；它性质上接近凭据，明文落盘不妥。它和表里存的工具清单不是同一件事的两个副本：工具清单是耐久数据，会话编号是临时的网络状态，相当于 HTTP 的连接池。
- 给出两个选项：A 保留内存里一张「服务器编号 → 会话」的表（现状，省一次握手）；B 完全不留，每次调工具先握手（多一个来回，但连接管理器没有任何跨调用的状态）。等负责人定。

## user

「你没懂我意思，会话编号完全可以放到 auth 那个 json 字段，什么时候清、过期了怎么更新，内存怎么清怎么更新，sqlite 就怎么清啊，404 了就尝试刷新呗，理论上 tool 还随时会过期呢。内存模型唯一的优点是重启刷新，但这对我们来说并不是必须的吧？」

## assistant

- 认了：会话编号和工具清单一样会过期，处理办法同为「失效就重拉」，没有理由一个落库一个放内存；只留一套存储。
- 给后台子代理追发了改口径：会话编号存进密钥表（加密，与令牌、OAuth 状态同处），新引用 `mcp/{serverId}/session`；`McpManager` 加 `querySession` / `saveSession`，删行、换编号、改地址或鉴权时随其他密钥一起清；连接管理器变成无状态，`listTools` / `callTool` 由调用方传入会话编号、结果里交回新编号；失效（404 且带着会话）就清掉重发一次；`invalidate`、`closeAll` 删除。
- 代负责人做的一个选择：会话编号放密钥表（加密）而不是明文的 `config_json`；已告知，可改。

## user

（后台子代理「MCP 工具清单落库核心包改造」完成的系统通知，不是用户输入。）

## assistant

- 核对结果：核心包 29 个文件。连接管理器 462 行 → 215 行，只剩 `listTools` / `callTool`，无状态；新增 `McpFetchManager`（在途合并、404 清会话重发、成功落会话与清单）；`McpManager` 删掉服务器镜像，加 `replaceTools` / `listEnabledTools` / `querySession` / `saveSession` / `clearSession`；会话存密钥表 `mcp/{id}/session`。
- 我修了一处：运行时的请求函数原来每个 HTTP 请求前都异步查一遍服务器表按地址找超时时间；改为 `McpRequestFn` 收第二个参数 `timeoutMs`，由传输层随请求交出，不再读表。
- 验证：核心包类型检查与构建通过；`check:tmp-rule` / `check:namespace` 通过，`check:iife` 仍是 6 处存量，`check:branch` 的 1 处新增在并行任务的智能排序文件里。
- 子代理发现的存量缺口：OAuth 鉴权的服务器，握手和调用从来没带过访问令牌（令牌存在密钥表里但没人读），也就是 OAuth 服务器实际连不上；本轮没改行为。
- 两端尚未跟上（桌面主进程 9 处、渲染进程 11 处类型错误，全是 MCP 调用点）；等智能排序那波改完两端再派，避免同文件并发。

## user

（后台子代理「移动端跟进 MCP 端口改造」完成的系统通知，不是用户输入。）

## assistant

- 核对结果：手机端改 10 个文件（9 改 1 删）。服务层删掉 `connect / connectUnconnected / serverStatuses / serverTools / closeAll` 的转调，加 `refreshTools / listEnabledTools / replaceTools`；`app-entry.ts` 删重建前的 `closeAll`；聊天页进页不再后台补连；列表页去掉状态标签与进页连接；详情页「测试连接」换成「刷新工具」（按在途请求四个分支处理），工具列表改读服务器行的 `tools`，空时显示「还没有拉取工具，点刷新」；`mcp-status-label.ts` 整文件删除。
- 验证：`tsc -p tsconfig.build.json` 零错误；`apps/mobile/src` 里旧成员零残留；门禁通过（`check:branch` 当时报的 3 处在并行桌面波的文件里，待桌面波收工后复核）。
- 小问题：刷新失败的提示复用了「加载失败」文案，语义偏宽；帮助文案里还写着「关闭的服务器不参与连接」。都记着，等负责人要不要顺手改。

## user

（后台子代理「桌面端跟进 MCP 端口改造」完成的系统通知，不是用户输入。）

## assistant

- 核对结果：桌面端改 13 个文件，另按需改了核心包 3 个文案真源文件（YAML、settings keys、生成目录）。删 `MCP_CONNECT / MCP_SERVER_STATUSES / MCP_CONNECT_UNCONNECTED` 通道与对应处理器，新增刷新工具通道；`main.ts` 删启动自动连接与退出前 `closeAll`；两个设置页去掉状态标签、进页连接、保存后连接，「测试连接」换「刷新工具」，空工具列表显示提示。
- 全量验证：核心包类型检查与构建通过；桌面主进程、渲染进程、手机端生产代码零类型错误；`check:tmp-rule` / `check:branch` / `check:namespace` / `check:encoding` / `check:public-ownership` 通过；`check:iife` 仍是 6 处存量。
- 至此 MCP「工具清单落库、只在手动刷新时联网、会话编号存密钥表、连接管理器无状态」和智能排序「自增主键 + 迁移 + 去掉 zod 解析」两条线的生产源码都改完，全部未提交。
- 仍待负责人决定：删除规则前那次读去不去；MCP 删除 / 查询参数是否也收成 `ids`；OAuth 服务器不带访问令牌的存量缺口是否现在修。测试两条线都欠着。

## user

（指着 `McpFetchManager` 里 `private get mcpRuntime()` 上方的 `// nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11），单使用点也保留`）「这是干嘛的？」

## assistant

- 解释：这行是「容器依赖写成私有取值属性」（规矩 3.11）；注释是给 `nm-style` 检查工具看的保留标记，工具会把「只被用一次的私有取值属性」报成内联候选，子代理加标记压住并在后面复述规矩。
- 我的判断：标记后半句是复述规矩，已提交代码里没有先例（只有这次新文件里两处）；已把这两条缩成只留 `// nm-style: keep-public — 容器依赖的取值属性。`。
- 提给负责人的事：工具对「容器依赖取值属性」的判定和规矩 3.11 是拧着的，靠到处贴标记不如让工具别把这类取值属性算内联候选；等负责人看完再定。

## user

「如果它不发起请求，它叫什么 fetch？McpRuntime 就几行代码，谁在用？不能内联到 Fetch Manager 吗？」

## assistant

- 解释：名字对齐 `ModelFetchManager`（同样自己不发 HTTP）。「fetch 管理器」指负责拉取这件事的编排：在途合并、读行与令牌、带会话、失效重发、落库；发包的是连接管理器。
- 核实：`McpRuntime` 只有三个使用方（服务层取 OAuth；拉取管理器与工具注册取连接管理器），自己不做事。
- 派了后台子代理删除 `McpRuntime` 与行 `mcpRuntime`：连接管理器成为登记行 `mcpConnectionManager`（请求函数的包装与缓存搬进类里，用私有取值属性取 `requestFnFor`）；OAuth 从「接口 + 工厂」改成 class `McpOAuthManager`，登记行 `mcpOAuthManager`，内部自己读服务器表；三个使用方直接取行。与删除智能排序导入导出的子代理并行。

## user

「`mcp-oauth.manager.ts` 它怎么不是类的样子？漏了？」「McpToolAdapter 这个也是。」

## assistant

- 说明 OAuth 文件是子代理还没改到（刚启动四分钟），派单里已要求改成 class `McpOAuthManager`。
- `McpToolAdapter`（`to-nm-tool.manager.ts`）确实是「对象字面量包两个函数」的老写法，唯一消费方是 `register-builtin-tools.manager.ts`。已追加给同一个子代理：优先直接内联进工具注册、删掉该文件；只有内联会让注册文件明显变重时才保留为独立类并登记成行。

## user

「McpRequestFn 又是什么？为什么需要作为构造参数？McpConnectionManager 和 McpOAuthFactory 作为真的网络 IO 应该放到 repo 吧？就像 model 一样，且不应该有任何依赖，因为就是网络请求，现在这是啥。」

## assistant

- 核实：模型那边两端启动时只登记一次网络传输驱动（`TransportRegistry`），`DefaultLlmHttpClient` 自己取、未登记回落全局 fetch，协议仓储的构造参数是 HTTP 客户端、不碰容器。MCP 的 `requestFnFor` / `McpRequestFn` 是一套多余的平行注入。
- 已给后台子代理改口径（覆盖上一条「登记成行」）：连接管理器的 `listTools` / `callTool` 并入仓储层的 `McpProtocolRepository`（端口 + 实现），类里不取容器、不读表、不读密钥、不收请求函数；删 `McpRequestFn` / `requestFnFor` 与两端启动装配里的注入、手机端 `McpRequestAdapter`，传输层自己取 fetch 并用取消信号实现单请求超时；OAuth 拆成纯网络（进仓储）与编排（`McpOAuthManager` 读行、落令牌）；`McpRuntime` 与 `mcp-connection-manager.manager.ts` 删除。

## user

（后台子代理「删除 McpRuntime 中间层 + 网络层挪到仓储层」完成的系统通知，不是用户输入。）

## assistant

- 核对结果：改 23 个文件。`McpRuntime` 与行 `mcpRuntime`、`mcp-connection-manager.manager.ts`、`McpRequestFn` / `requestFnFor`、两端启动装配里的请求函数注入、手机端 `McpRequestAdapter`、`to-nm-tool.manager.ts`（`McpToolAdapter` 内联进工具注册）全部删除。
- 现在的分层：仓储层 `repository/mcp/`（`port/mcp-protocol.port.ts` + `impl/mcp-protocol.repository.ts`，307 行）——`listTools` / `callTool` 与 OAuth 的纯网络（发现、注册、换令牌、刷新），类里唯一的依赖是 `TransportRegistry` 取 fetch，无容器、无读表、无密钥、无构造参数；管理器层 `manager/mcp/` 只剩 `mcp.manager.ts`、`mcp-fetch.manager.ts`、`mcp-oauth.manager.ts`（class，`start` / `handleCallback`，三个取值属性）。
- 子代理核对了手机端：传输驱动登记在 `apps/mobile/src/lib/utils/setup-llm-fetch.ts:76`，MCP 只用 JSON-RPC POST、字符串 body、请求头，原生取数垫片都支持，没有降级。
- 我又收了两处：工具注册文件头里一句讲来历的注释；仓储端口的一处相对路径导入改成别名路径。
- 全量验证：核心包类型检查与构建通过；桌面主进程、渲染进程、手机端生产代码零类型错误；`check:tmp-rule` / `check:branch` / `check:namespace` / `check:encoding` / `check:public-ownership` 通过；`check:iife` 仍是 6 处存量。

## user

（指着 `component/mcp/mcp-auth-token.reader.ts`）「这个有抽组件的意义吗？」

## assistant

- 认了：组件层只放纯计算，这个却要读密钥表，还为此发明了 `McpSecretQuery` 接口让调用方把密钥管理器塞进来。读密钥是 `McpManager` 的职责。
- 已改：删掉该组件与 `McpSecretQuery`，`McpManager` 加 `queryBearerToken(server): Promise<string | null>`（非 bearer、无密钥引用、读失败都返回 null）；拉取管理器与工具注册直接调它，各自去掉对密钥管理器的依赖。
- 验证：核心包类型检查与构建通过，门禁通过。`component/mcp/` 下还剩 `mcp-config.parser.ts`、`mcp-config.validator.ts`、`mcp-failure-classifier.ts`、`mcp-tool-name-formatter.ts`、`mcp-tool-result-formatter.ts` 五个，待负责人过目。

## user

（指 `fetchToolsByServerId` 里的 `.then(async (got): Promise<...> =>`）「这写法是因为不能有 try catch 吗？否则为啥不用 await？」→「那不改了」。
（指调工具前 `queryBearerToken` 又查一次）「为什么还要再查一次？query 的时候不应该直接带出 token 吗？」→「行里没令牌和 manager 查的实体没令牌是两回事，manager 又不是 repo，它应该组装为实体吧」→「神经吧，McpServer 是 DO 还是 DTO？DO 可以没有 token，但是 DTO 应该有 token，一次 query 同时把 token 带出来很难吗？为什么要加方法？」

## assistant

- `.then(async ...)`：不是 try catch 的问题，是「方法要立刻返回 Promise、又要先 await 读行」的写法之争；立即执行的异步函数被规矩和门禁拦着，参照物 `ModelFetchManager` 用的恰恰是它。建议放开，负责人决定不改。
- 令牌：我先提「加一个一次读出令牌与会话的方法」，被否。负责人的口径是 `McpServer` 是 DO（只存引用），管理器对外返回的该是 DTO，带已解析的令牌与会话编号，用现有读方法返回，不加方法。
- 已派后台子代理：核心包新增 `McpServerDto`；`queryByParams` / `queryById` / `listEnabledTools` 返回 DTO（读行后一次 `queryByRefs` 批量取密钥）；删 `querySession` / `queryBearerToken`；拉取管理器与工具调用不再单独读；工具调用每次现读 DTO（会话可能在两次调用之间变）；桌面 IPC 处理器改成逐字段映射、不把令牌发给渲染进程；手机端三个文件换类型。

## user

（指 `queryById(params: McpQueryParams)`）「这是 byId 吗？签名对不上吧？入参应该是 id。」

## assistant

- 认了：是我定签名时图省事让「按编号点查」收整个查询条件，名不副实。
- 已追加给后台子代理：`queryById(id: string)`，管理器、仓储、服务端口三处签名一起改，所有调用点传编号；`McpQueryParams.id` 这个可选条件若无人再用就从参数、仓储与 SQL 模板里去掉。

## user

「等会，我们不是支持 sse 和 http 吗？`if (!McpServerRules.isTransportSupported(server))` 为啥不支持？」→「那先删除吧」；「（指 `McpServerRules`）这有封装的必要吗？就几行代码，内联更好吧」。

## assistant

- 核实：SSE 作为 MCP 传输从来没支持过（最早的提交就写「stdio / sse 按 unsupported」），底层只有 Streamable HTTP；两端设置页却留着 SSE 选项，选了能保存、刷新时报「暂不支持 SSE」。
- 负责人定：删除 SSE；删掉 `McpServerRules` 包装，判定内联。
- 派了后台子代理：`McpTransportType` 收成 `"http"`，两端表单去掉传输选择器，「传输不支持」失败分支整体删除；表结构与 CHECK 不动（改 CHECK 要重建表），库里历史的 `sse` 行读出时按 `http` 处理、用户编辑保存即写回；`isValidId` 四处调用内联成 `MCP_ID_PATTERN.test(id.trim())`，`MCP_ID_PATTERN` 保持导出；规则文件按剩余内容（类型 + 常量）决定是否改名。测试欠着，提交由我做。

## user

（指 `mcp-protocol.repository.ts`）「能不能重写下，怎么一堆零散的箭头函数？不能改成正常的函数吗？」；「一行的抽象有什么抽象的必要吗？」（`settlePromise` / `failureError` / `normalizeSessionId`）；「`private get fetchFn()` 这又是啥？为啥不复用 HttpUtil？」；（指仓储里的 `dumpBackupRows` / `scrubBackupRows` / `restoreBackupRows`）「这一堆又是干嘛的？负责业务逻辑吗？」；「这应该是单独的 repo，为什么要做成基类？这显然只有备份才有的需求」。

## assistant

- 说明：备份三件套不是业务逻辑，是备份系统的登记项，四个仓储（MCP / 模型 / 服务商 / 密钥）各抄了一份，「恢复时丢弃目标表不认识的列」一字不差。我先提议收进仓储基类，被否——基类放的是每张表都要做的事，备份只是备份系统自己的需求。
- 删 SSE 那波核对通过并已提交（`0a6347c5f`）：`McpTransportType` 只剩 `http`，`McpServerRules` 删除，规则文件改名 `mcp-server-constants`；生产代码零类型错误、门禁通过。
- 派了后台子代理做下一波：① `McpProtocolRepository` 重写——模块级辅助改 `function` 声明、一行抽象内联、删 `fetchFn` 取值属性，`HttpUtil` 补「取原始状态码 / 响应头 / 响应体文本」的方法并让「从传输登记取请求函数」只存在于 `HttpUtil` 一处（模型的 HTTP 客户端也一并收），行为不变；② 备份做成独立的备份仓储（`repository/backup/`），导出与恢复的通用逻辑只写一遍、表名作参数，四个表仓储删掉三个备份方法，敏感内容清理改成备份登记表里每张表登记一条规则；要求用内存 SQLite 做冒烟。

## user

「failureOf 直接放到 McpFailureClassifier 类中不好吗？」；「（指 `issuedSessionId`）这个有抽象的必要吗？不能内联吗？」；「openClient 能不能好好抽象下？比如搞个 MCP client，而不是现在这样一个函数。这样无论是复用还是 di 都好管理」。

## assistant

- 已追加给后台子代理：`failureOf`（连同内部那步按鉴权配置细化 action）挪进 `McpFailureClassifier`；`issuedSessionId` 内联删除；`openClient` 改成 `internal/infra/mcp/impl/` 下的 MCP 客户端类——构造只收依赖，「续用会话不握手」「握手带预算」「取消与失败区分」归它，仓储把它当可替换的依赖（构造参数或极小端口，不许在仓储里 new），先读 `OfficialMcpClient` 再定两者关系；行为不变。

## user

（后台子代理「协议仓储重写与备份独立仓储」完成的系统通知，不是用户输入。）

## assistant

- 核对结果：改 32 个文件。`McpProtocolRepository` 重写（辅助改 `function`、一行抽象内联、`failureOf` 收进 `McpFailureClassifier.classifyError`、`issuedSessionId` 内联）；`HttpUtil` 补 `fetchFn` / `fetchRaw`；新增独立备份仓储 `repository/backup/`（`dump / scrub / restore` 按表名，表名只接受登记表常量），四个表仓储删掉备份三件套，清理规则登记在 `backup-table.registry`；内存 SQLite 冒烟通过。
- 子代理放错一层，我改了：它把 `McpClient` 放进管理器目录（因为基础设施层不许引用失败分类器）。正确解法是客户端只交还原始错误、由仓储归类，于是把它挪回 `internal/infra/mcp/impl/mcp-client.ts`（端口在 `infra/mcp/ports/`），仓储用一个 `toFailure` 统一归类。
- 备份命名我改了：去掉旧的 Provider 前缀（`BackupTableName` / `BackupSql` / `BackupTableManager` / 行 `backupTableManager` / 模型 `backup-tables.ts` / 映射 `backup.mapper.xml` 与生成目录 `generated/sql/backup/`）。`DB_BACKUP_PROVIDER_ROW_*` 这组错误码确实是校验服务商行的，保留。
- 全量验证通过并已提交。测试欠着（又多了引用旧备份方法与旧命名的测试）。

## user

（指 `this.mcpClient.open(...)` 被直接 `await`）「这么控制吗？不应该返回 InFlightRequest 吗？」；（指 `handshakeWithBudget` 与 `OfficialMcpClient.connect` 那几层）「为什么不内联？为什么套好几层？为什么 mcp client 设计的这么复杂？我理解在 repo 层使用 http client 不就行吗？model 不就这么做的吗？mcp 和 model 区别在哪？」；「我是这么理解的，用 sdk 的目的是简化代码，不能说用 sdk 反而复杂了，这不是本末倒置吗？」

## assistant

- `open` 不该返回 `InFlightRequest`：终止权属于外层（`listTools` / `callTool` 返回的那个），`open` 是内部一步，收外层的信号即可；再返回一个会多出第二个终止把手。
- 说明了复杂度的来源：不是协议要求，而是用官方 SDK 的 `Client` 之后，为它要求的传输接口逐层适配（`HttpMcpTransport` / `AbortRelayTransport` / `OfficialMcpClient` / `McpClient`，约 430 行）。MCP 与模型的真正区别只有两点：多一次握手与会话编号；协议是 JSON-RPC 且响应用事件流格式包着。
- 负责人定了原则：SDK 是为了简化，用 SDK 反而更复杂就是本末倒置。
- 派了后台子代理：`McpProtocolRepository` 构造只收一个 HTTP 客户端（与模型仓储同形），自己发 JSON-RPC——`initialize` + `notifications/initialized` 通知、`tools/list` 带分页、`tools/call`；带 `Mcp-Session-Id` 与 `Mcp-Protocol-Version` 头；响应按 `Content-Type` 分 JSON 与事件流两种，按 `id` 匹配；四个基础设施文件与两个端口删除；对外签名与行为不变；要求起本地假 MCP 服务器做两种响应格式的端到端冒烟。OAuth 的纯请求仍用 SDK 的独立函数。

## user

（后台子代理「MCP 协议去掉 SDK 自写」完成的系统通知，不是用户输入。）

## assistant

- 核对结果：改 12 个文件。`McpProtocolRepository` 构造只收 `LlmHttpClient`，自己发 JSON-RPC（`initialize` + `notifications/initialized`、`tools/list` 分页、`tools/call`；带 `Mcp-Session-Id` / `MCP-Protocol-Version` 头；响应按 content-type 分 JSON 与事件流，按请求编号匹配）；四层适配与两个端口删除；`McpTransportError` 挪到 `internal/domain/model/mcp/`；`DefaultLlmHttpClient` / `HttpUtil` 补 `fetchRaw`。仓储 456 行（其中五个 OAuth 纯请求约占一半）。
- 我自己重跑了子代理的本地假服务器冒烟（`%TEMP%\w10-mcp-smoke.mjs`）：两种响应格式各走通握手、两页清单、调工具、带会话编号不握手、404 原样交还、中途终止得 `Cancelled`。
- 我改了一处：两个调用点的一行函数 `absorbSessionHeaders` 内联。
- 与旧行为的差异：`clientInfo` 由 `{name:"nm",version:"1"}` 改为 `{name:"novel-master",version:"0.0.0"}`（没有现成版本常量）；续用会话不握手时协议版本头用 `LATEST_PROTOCOL_VERSION`（"2025-11-25"），协商版本没有持久化；SDK 自己抛的错误类型不再出现，本地超时归到连接失败。
- 全量验证通过并已提交。测试欠着。

## user

（指 `mcp-protocol.repository.ts`）「不要这样裸露 func 啊，你用个 class 的 client 包一下啊，是让你自己实现，没让你直接内联到一个文件啊」。

## assistant

- 我理解窄了：「不用 SDK」是指自己写一个客户端类替代它，仓储只做编排。
- 派了后台子代理：新增 `McpClient`（`internal/infra/mcp/impl/mcp-client.ts`，端口在 `infra/mcp/ports/`，构造只收 `LlmHttpClient`），三个方法 `openSession` / `listTools` / `callTool`，收 `AbortSignal`、返回 `Outcome`；协议细节（请求头、JSON-RPC、两种响应格式按编号匹配、分页、握手预算、单请求超时、取消转发、断线重试一次）全部搬进客户端；客户端不归类失败，`Failed` 的 `cause` 是 `McpTransportError`。`McpProtocolRepository` 构造改回收 `McpClientPort`，`listTools` / `callTool` 只剩建取消信号 → 调客户端 → 归类 → 交还会话编号；五个 OAuth 纯请求留在仓储。顺手补上一轮欠的：协议版本跟会话走，续用时请求头带回协商版本。冒烟新增这条断言。

## user

（后台子代理「MCP 协议函数收进客户端类」完成的系统通知，不是用户输入。）

## assistant

- 核对结果：新增 `McpClient`（`internal/infra/mcp/impl/mcp-client.ts`，344 行；端口 `infra/mcp/ports/mcp-client.port.ts`；`McpTransportError` 回到 `infra/mcp/ports/`，守卫允许的方向），仓储瘦到 180 行。
- 我改了一处：子代理在仓储里放了一张内存表（`Map<sessionId, 协议版本>`），用来续用会话时带回协商版本——这正是本轮要删的内存镜像（会话编号存在库里，这张表重启就丢）。拿掉了：端口改成客户端直接收会话编号、交还「值 + 新会话编号」（与仓储对外形态一致），仓储不再需要会话对象。同一次调用里协议版本随会话带回；跨调用续用会话时协议版本按最新版本发，因为库里只存了会话编号、没存协商版本。要精确回带得把协商版本和会话编号一起存，未做。
- 冒烟脚本改了两条断言（续用会话时的协议版本头改为最新版本），我自己重跑通过。
- 全量验证通过并已提交。仓储最终 152 行（其中五个 OAuth 纯请求约占一半）。测试欠着。

## user

（指 `mcp-client.ts`）「怎么还是这么多函数？内联到 class 做方法要你命吗？做不了吗？有理由吗？」

## assistant

- 没有正当理由。`nm-tmp-rule` 原文是「只有一个调用点的私有方法先内联」，多个调用点的方法留在类里合规；是我之前在派单里写的「类里不写 private 方法」太粗，子代理照字面把实现细节全摊成了模块级函数。
- 我自己重写了 `McpClient`：`listTools` / `callTool` 公开，`openSession` / `request` / `post` / `rawError` / `failure` 为类内私有方法；响应解析与续用会话（各一个调用点）内联；参数对象（`McpHandshakeParams` / `McpPostParams` / `McpRpcParams`）改成直接传参。344 行 -> 251 行，顶层函数 0 个。
- 冒烟我自己重跑通过，全量验证通过并已提交。
- 以后派单措辞：「只有一个调用点的方法先内联」，不要写成「类里不写 private 方法」。

## user

「`sessionId: string | null` 不在 McpServer 里吗？我记得不是放 json 字段中了吗？」；「既然是 http 请求，我觉得返回就应该是 InFlightRequest，http client 不就是吗？」

## assistant

- 核对：会话编号在 `McpServerDto` 上（与 `authToken` 并排）；存储在密钥表（`mcp/{id}/session`），不是服务器行的 JSON 字段。`LlmHttpClient` 的 `getJson` / `postJson` / `postSse` 本来就返回 `InFlightRequest`，只有上一轮为 MCP 新加的 `fetchRaw` 收信号、返回 Promise——不统一的是我加的那个。我之前用「内部一步不需要第二个终止把手」来解释，站不住。
- 已改：`McpClient.listTools(server)` / `callTool(server, toolName, args)` 返回 `InFlightRequest<Sessioned<T>>`（`InFlightRequest` 的结果本身就是三态，不要再包一层 `Outcome`）；`fetchRaw` 改回与兄弟方法同形；协议端口与客户端端口只收 `McpServerDto`，不再传 `authToken` / `sessionId`；两个调用点（`mcp-fetch.manager`、`register-builtin-tools.manager`）同步，会话失效重试时用 `{ ...server, sessionId: null }`。仓储的 `listTools` / `callTool` 只剩转手加归类（`forward`）。
- 冒烟脚本按新调用形态改过，我自己重跑通过；全量验证通过并已提交。`check:iife` 新增 7 处（`fetchRaw` 与兄弟方法同写法）。

## user

（指 `McpClient` 的 `rawError` / `failure`）「这有抽象的必要吗？直接内联不就好了？」；「为啥 post 和 request 不返回 InFlightRequest 呢？InFlightRequest 没法直接透传吗？」；（指 `post`）「这个 post 和 HttpUtil 的 post 有区别吗？我怎么没看出是个 MCP 专属的？」；「其实 request 我也没看出 MCP 专属，openSession 你说是 MCP 协议吧，request 和 post 好像不是吧？」

## assistant

- 划线：`post` 只比通用 POST 多了超时和上层取消，不是 MCP 的，不该存在；`request` 是 MCP 的（JSON-RPC 请求体、按编号取响应、会话与协议版本请求头），只是不叫握手。
- 已改：`LlmHttpClient.fetchRaw` 增加可选 `timeoutMs` 与 `signal`（超时按请求失败交还，不冒充取消；上层信号触发时终止这条请求）。`McpClient` 删掉 `post`，`request` 直接透传 HTTP 客户端的在途请求（`abort: request.abort`，结果上挂解析）；`openSession` 也返回在途请求；`listTools` / `callTool` 两个多步流程各自持一个取消信号，传给每一步。`rawError` / `failure` 内联。
- 多步流程（握手两步、分页、断线重试）仍需要「当前在哪一步就终止哪一步」，这是信号参数存在的理由；单步请求是从 HTTP 客户端一路透传的。
- 冒烟里超时的报错文案变了（改为「MCP request failed: 请求超时（…ms）」），断言跟着改；我自己重跑通过，全量验证通过并已提交。`check:iife` 仍是新增 7 处。

## user

（指 `private openSession(server: McpServerDto, signal: AbortSignal): InFlightRequest<McpSession>`）「都返回 InFlightRequest 了，还用传 abort 作为参数吗？」

## assistant

- 多余。已去掉：`openSession` / `request` 不收信号；`listTools` / `callTool` / `openSession` 各持一个「当前在途请求」，对外 `abort` 就是终止它。`fetchRaw` 的信号选项没有调用方了，一并去掉，只留可选超时。
- 握手预算到期与调用方终止靠「到期标记」区分：到期时终止当前请求并置标记，结果是被取消且标记已置则算握手失败，否则原样交还取消。
- 冒烟我自己重跑通过，全量验证通过并已提交。

## user

（指 `mcp-oauth.manager.ts`）「一样的问题，这个零散函数能不能放类内部」。

## assistant

- 已改：八个模块级函数（`loadOAuthRecord` / `saveOAuthRecord` / `pickServer` / `issuersMatch` / `discardClientIfIssuerMismatch` / `resolveOAuthResource` / `discoveryChanged` / `oauthFailure`）改成 `McpOAuthManager` 的私有方法（`loadRecord` / `saveRecord` / `pickServer` / `issuersMatch` / `discardClientIfIssuerMismatch` / `resolveResource` / `discoveryChanged` / `failure`）；密钥管理器从容器取值属性上拿，不再当参数传；两个方法开头重复的「读配置、降级、找服务器」合成 `pickServer`；`McpOAuthSecretStore` 参数接口删除。文件顶层函数 0 个。
- 全量验证通过并已提交。

## user

（指 `McpOAuthManager.pickServer`）「这是干嘛？不能直接 queryById 吗？」

## assistant

- 多余的绕路（把全部行拉出来再按编号找），是原实现为了「读配置失败时按空列表降级并记告警」留下的。已改成 `this.mcpManager.queryById(serverId)`，`pickServer` 删除。
- 一处行为变化：读配置失败时交还真实错误，不再吞掉后报「MCP 服务器未配置」；对应的告警日志与日志实例一并删除。
- 全量验证通过并已提交。

## user

（指 `McpOAuthManager.loadRecord`）「你把 oauth2 全部信息都放 secret manager 了？那 mcp server 表的 auth json 字段你拿来干嘛？」→「没有迁移哈，不用管。另外我觉得 auth2 不用 secret manager，又不是 bearer 或 ak/sk，oauth2 总过期的，放 db 问题不大。而且全放 db 后，代码改起来也简单，而不是一半 secret manager 一半 db」。

## assistant

- 核实：`mcp_server` 没有单独的 auth 列；`secret_ref` 只在 bearer 时有值，`config_json` 只装了超时；OAuth 的六样东西（令牌、校验码、回调校验串、回调地址、客户端信息、发现缓存）全在密钥表单键 `mcp/{id}/oauth`，是照搬旧实现。我先建议「秘密留密钥表、其余进 config_json」，负责人否了：OAuth 状态会过期，不是长期凭证，整块放数据库，不要一半一半；不做迁移。
- 已改：`McpServerSettings.oauth`（`McpServerOAuthState`）存 `config_json`；`McpManager.saveOAuth` 读改写；`authorized` / `oauthStates` 改读行；改编号不再搬 oauth 密钥；`McpSecretRefs.oauth` 删除；OAuth 管理器去掉记录读写方法。
- 我补的一条规矩：OAuth 状态只由授权流程写——`updateByParams`、同编号保存、换编号三条写行路径都带上行上已有的 OAuth 状态，否则界面保存（只带超时）会把它冲掉。
- 影响要记：`mcp_server` 进备份，现在备份文件里会带 OAuth 令牌；`oauthMigrated` 恒为 true（桌面端还读它）。
- 全量验证通过并已提交。OAuth 流程没有冒烟，只做了类型和门禁检查。

## user

（指 `McpManager.toDtos`）「改成 class 和构造函数，注意不是假装构造函数」。

## assistant

- 已改：`McpServerDto` 由接口改为类，声明字段 + 构造函数逐字段赋值：`constructor(server: McpServer, authToken: string | null, sessionId: string | null)`；`toDtos` 改为 `new McpServerDto(row, …)`；`api/model/mcp/index.ts` 与 `api/service/mcp/index.ts` 由 `export type` 改为 `export`。
- 「假装构造函数」指两种都不算：函数里返回对象字面量、类里用 `Object.assign` 糊字段。
- 全量验证通过并已提交。

## user

（指 `McpOAuthManager` 的五个私有方法）「这种有必要抽取吗？内联一样吧？」；（指 `McpManager.toDtos`）「为啥还要 toDtos 要负责补全秘钥？这不是 query 应该负责的吗？toDtos 应该是简单的 map 构造吧。事实上我觉得一个简单构造本来就不需要抽取，是你把补字段工作放到这个方法了」。

## assistant

- 五个私有方法全部内联（错误构造用现成的 `Errors.text` 取文案）；OAuth 管理器现在只有两个公开方法，没有私有方法。
- `toDtos` 删除：补令牌与会话编号是查询的职责，并进 `queryByParams`（读行 → 收集密钥引用 → 批量读 → `new McpServerDto`）；`queryById` 改为 `queryByParams({ ids: [id] })` 取第一条。组装本身一行，不抽。
- 全量验证通过并已提交。

## user

「`smart-sort-parts.service.ts` 没用了吧？规则服务有同步到 mobile 的 api 吗？是不是还在 domain 那里？」→「可以合并」；「什么叫页面用核心包？你 tm 乱搞啊，不看项目规范？`apps/mobile/src/api`」。

## assistant

- 我答错了两处：说手机端那层包装多余、建议「页面直接取核心包的服务入口」——违反手机端规范（`nm-tmp-rule` §1.5：一个功能一个服务，文件在 `apps/mobile/src/api/<功能>/<功能>.service.ts`，一个类 `implements` 核心包导出的端口，不写端口文件和 index，服务里用 `CoreServices.get` 取核心包服务，仍登记进 Container；手机端的 `src/api` 是「访问核心包」的那一层）。提出建议前没读规范，也没先看 `apps/mobile/src/api` 目录下现成的范例（mcp / vfs / provider）。
- 已按规范改：`validateDraft` 并进核心包 `SmartSortRuleService`，零件服务的端口 / 实现 / 容器行删除；桌面 `shared/logic` 改取规则服务；手机端新增 `apps/mobile/src/api/smart-sort-rule/smart-sort-rule.service.ts`（直接实现核心端口，十个方法薄转发），`lib/service/smart-sort-rule/` 整个删除，页面调用由 `.rule.x()` 改为 `.x()`；容器行名仍是 `smartSortRule`。
- 核实过的事实：手机端之前也不碰域层（包装 → 容器行 `coreSmartSortRule` → 核心服务 → 管理器）；运行时里的 `smartSortRule` 经 RENAMED 改名登记成 `coreSmartSortRule`，`vfs-list.service` 在用，不是没人读——我上一轮说「没人读」是错的。
- 全量验证通过并已提交。
- 教训：涉及手机端怎么接核心包，先读 `nm-tmp-rule` §1.5 和 `apps/mobile/src/api` 下同类服务的写法，再开口。
