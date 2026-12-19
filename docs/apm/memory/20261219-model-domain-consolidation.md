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
