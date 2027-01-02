---
date: 2027-01-02 13:32
title: run-agent-turn 里 runnerEmittedTerminal 哨兵是干嘛的
keywords: runnerEmittedTerminal, markRunnerTerminal, finishTurnFailure, TurnRunFailedEvent, PreludeRunFinishedEvent, EVENT_AGENT_RUN_FAILED, EVENT_AGENT_RUN_FINISHED, 终态恰好一条, 补发 FAILED(''), agent-turn.manager, agent-runner.manager, 前奏, 终态观测窗
abstract: 负责人问 agent-turn.manager.ts 里 runTurn 的 runnerEmittedTerminal 是干嘛的。它是一个「本次 run 期间核心是否已经发过本会话终态事件」的哨兵布尔：在调用运行器前订阅总线上的 FINISHED/FAILED，命中本 sessionId 就置真，finally 退订；失败收尾 finishTurnFailure 只在它为假时补发一条 runId 为空的 FAILED。存在的根因是一轮运行被劈成前奏与运行器两段，双端要求终态恰好一条，既不能漏发也不能双发。
---

user:
（恢复 sess_8baeecbd 的记忆后）贴出 agent-turn.manager.ts 里 runTurn 的一段：`let runnerEmittedTerminal = false;` 连同它的声明注释，问这是干嘛的？

assistant:
它是「本次 run 期间，核心有没有已经给这个会话发过终态事件」的哨兵，只服务于一个判断：失败收尾时要不要补发一条 FAILED。

- 为什么要它：一轮运行被劈成两段——agent-turn 这边的前奏（查会话、落用户消息、解析智能体定义等）和 agent-runner 那边的循环。两段都可能失败，而两端（desktop 的占用计数 refcount、mobile 的 uiRunning 与错误弹窗）要求「终态事件恰好一条」。少了终态双端永远收不了口，多了会重复收尾。
- 怎么工作：`markRunnerTerminal` 回调按 `payload.sessionId === session.id` 过滤，命中就把标志置真。订阅在调用 `runner.run` 之前装上（`agent-turn.manager.ts:539-540`），在 `finally` 里退订（`:572-573`），所以观测窗只覆盖调用运行器期间。运行器发终态和返回结果是同步总线上的同一时序：它先 publish FAILED / FINISHED 再返回 `Result.err` 或 throw，所以 `runResult` 到达 `:566` 时标志已经是真。
- `finishTurnFailure`（`:323-333`）的唯一分支：标志为假才 publish `TurnRunFailedEvent`（runId 为空串）；为真就绝不补发。AppError 沿 `Failed` 交回，未知异常按转码矩阵继续 throw。
- 什么时候为假：前奏（订阅窗之前）抛错，或运行器在发出「运行开始」之前的前置读写里抛错——这两种情况双端只会看到 reject，必须补发才能解锁输入框、收敛占用计数。
- 为什么按 sessionId 不按 runId：runId 在运行器内部才生成，markRunnerTerminal 拿不到；同一个总线上还有 task 工具派生的子 run，它们的终态带子会话 id，所以要过滤掉。同一会话不能并发两个 run（宿主门禁），所以窗内命中本会话的终态实际上就是本 run 的。
- 历史：spec 原本的守卫是 `runnerEntered`（进运行器前置真就不再补发），实测在 STARTED 下移后 findById / 偏好读窗口会漏发导致 refcount 永久泄漏复发，于是改成观测真实终态的 `runnerEmittedTerminal`（T-STARTED-DOWN 锁定，见 20260928-context-usage-token-perf 第 436 行）。2026-10 大 CR 曾标过「注释说 runId 语义、实现是 sessionId 语义」的口径差，现在注释已改成明说按会话 id 过滤。
- 已知评价：它是接缝补丁而非业务逻辑——服务层为了知道自己刚调用的对象发没发终态，得去订阅总线监听它。若把前奏与运行器循环合并，这个标志就退化成一个普通布尔、收口 try 也只剩一个；20261229-tool-context-regroup 第 102 轮记为「没做的」。

user:
有点莫名其妙。这种状态字段不应该是发终态的时候由发的那一方顺手填充吗？为什么需要哨兵？

assistant:
负责人的直觉是对的，哨兵不是必要的，是两段式结构逼出来的。核实后的事实：运行器在发出 STARTED 之前的已知失败（模型缺失 :218/:221、服务商缺失 :227/:230、密钥缺失 :235、偏好读失败 :256）全部只返回 `Result.err`、不发任何事件；STARTED 之后的失败则先发 FAILED 再返回 `Result.err` 或 throw。于是同样一个 `Result.err` 交到外层时，有的带过事件、有的没带过，返回值本身分不出来——哨兵就是用来补这个信息缺口的。更干净的做法是让知道事实的一方把事实带出来：要么运行器对 STARTED 前的失败也自己发 FAILED（补发职责收进运行器，外层只管前奏，此时标志与两处订阅可以整个删掉），要么让返回值标明「终态已发」。本轮只做评估，未改代码。

user:
关于失败，目前不都是走 Either 了吗，怎么还会有 throw？就算是 throw，catch 完不一样能处理吗，为什么还要哨兵？

assistant:
两点澄清。① 没有全走 Either：错误通道迁移的第一原则是「已知走返回值，未知走 throw」（`Result` 的 E 只装业务失败 AppError，不谎报），所以运行器 `:323` 对非 AppError 仍然 throw，这是有意的。② 「catch 完自己处理」正是现在外层在做的，卡点不在 throw，而在运行器对已知失败是「先发 FAILED 再返回 `Result.err`」（`:310-320`）——外层拿到 `!ok` 想收口时事件已经发过一条，再发就是双发。要让外层能无条件收口，前提是运行器**不再自己发任何终态**，改由外层做唯一发出方（STARTED、FINISHED、FAILED 都在外层）。这样可行，哨兵和订阅同样能删；代价是 runId 要挪到外层生成再传给运行器，取消分支的 FINISHED(cancelled) 也改由外层按 `stop === "cancelled"` 发。与上一轮「运行器自己补发 STARTED 前的 FAILED」是两条路，二选一即可。仍未改代码。

user:
修吧。

assistant:
负责人拍板后动手，改动未提交（5 个文件）。

**选的路**：运行器发全，外层只管前奏。没选「外层发全」是因为盘点发现手机端一收到 STARTED 就清输入框，把 STARTED 提前到模型查找之前会让「模型缺失」时用户的话消失；而且 `AgentRunResult` 里没有 `vfsMutated`，外层拿不到。

**运行器 `agent-runner.manager.ts`**：新增闭包 `failBeforeStart`，发出「运行开始」之前的六处已知失败（模型查不到 / 已关闭、服务商查不到、密钥取不到、偏好读失败）先发 `FAILED(runId:'')` 再返回；`finishRunFailure` 末尾对未知异常的 `throw e` 改成 `Result.err(AppErrorOps.fromUnknown(e))`，运行器不再 reject。带 `keep-tmp-rule`（与 `finishRunFailure` 同族的生命周期发布）与一处 `keep-branch`（`apiKeyFound` 提前返回只是先发终态）。

**外层 `agent-turn.manager.ts`**：删掉 `runnerEmittedTerminal`、`markRunnerTerminal`、两处总线订阅和只为退订存在的 `finally`；`finishTurnFailure` 只剩 catch 一个调用点，按规范内联进 catch，未知异常同样包成 `INFRA_UNEXPECTED_ERROR` 后 `new Failed` 交回；两处 `return finishTurnFailure(x)` 改成 `throw x.error` 喂同一个漏斗（与同段既有写法一致）；运行器返回 `!ok` 时直接 `new Failed`，不再补发。注释里过时的「desktop refcount」「IPC 入口壳」「转码矩阵」说法一并清掉；`TurnRunFailedEvent` 的注释改成「运行器还没起步时失败的终态事件」。

**测试**：两份测试里六处 `assert.rejects` 改成断言 `kind === "failed"` 且错误码为 `INFRA_UNEXPECTED_ERROR`（原始错误挂在 `cause` 上）。

**验证**：core `tsc --noEmit` 零错误、`npm run build` 成功、`nm-style check --changed` PASS、throw-audit PASS、branch 门禁回到基线 30、tmp-rule 35→34、编码检查与导出面归属 PASS。**行为没能用测试验证**：`test/agent` 与 `test/service/agent` 在基线上就是红的（`da888fda8` 删了 `register-builtin-tools.manager.ts` 但 8 个测试还在导入；`run-agent-turn-abort-registry.test.ts` 调的 `service.run` / `service.isSessionRunActive` 已不存在、`unwrap` 遇到 cancelled 会直接报错；`agent-runner-failure-message.test.ts` 还导入已删的 `AbortScope`），文件级结果基线与改动后一致（18 过 / 45 不过）。试过把 `service.run` 机械迁到 `submitRun(...).result`，文件能起跑了但还有三层漂移，已撤回、记为欠账。

user:
`if (!appended.ok) { throw appended.error }` 这都改了，不能一步到位改成 Either 吗？

assistant:
对，哨兵没了之后「throw 喂漏斗」的理由也没了。外层改成无状态闭包 `failTurn`（发一条 FAILED('')、交回 `new Failed`），前奏里全部七处已知失败（会话未配智能体、定义查不到、末条读取失败、空输入、流式偏好读失败、模型解析失败、定义校验失败、落库失败、快照失败）直接 `return failTurn(x)`，catch 只兜真正的未知异常、同样经 `failTurn`。`agent-turn.manager.ts` 里不再有任何 `throw` 与 `nm-throw: keep`；`failTurn` 带 `keep-tmp-rule`，三处 `return failTurn(x.error)` 的提前返回带 `keep-branch`（脚本只认 `return Result.err` 的原样交还形态）。类型检查、构建、nm-style PASS，branch 回基线 30，tmp-rule 34。仍未提交。

后续同一轮的三件小事（负责人逐条点评）：① 四处手写的 `(a): a is RefAttachment / AnnotateDraft =>` 谓词全部删掉（TS 6.0 自动推断），涉及 agent-turn、attachment-hydrator、composer-draft 三个管理器；② `failTurn` 先按点评抽成 private 方法，随即按点评**内联**到十个调用点——每处就是「publish TurnRunFailedEvent + return new Failed」两行，构造表达式处先落 `const failure`；③ 注释里所有 failTurn 字样改回直接描述。内联后 tmp-rule 仍是 34（发布点都在早已登记为存量欠账的 `runTurn` 内）。

④ 负责人点评 `getLlmStreamEnabled` 那段：注释说「读失败退回默认」，代码却只对 `PREFERENCES_INVALID_VALUE` 退回、别的读失败直接杀掉整轮运行，两种失败对一个显示开关来说没有区别。拍板一律退回默认并记日志。同款写法共三处一起改：`agent-turn` 的主会话流式开关与子会话流式开关、`agent-runner` 的思考上下文开关；`PREFERENCES_INVALID_VALUE` 现在只剩仓储自己构造，管理器里不再按它分岔。

⑤ `AgentResolveManager.resolveApplicationModelIdForRun` 按点评内联进 `runTurn`（唯一调用方）：读工作区当前模型、读会话模型、空则 `AGENT_MODEL_NOT_SET`，三个失败点各自发 FAILED('') 后 `return new Failed`；`ResolvedRunModelIds` 类型删除，`agent-turn` 新增 `persistentStateRepository` / `modelManager` 两个取值属性、删掉 `agentResolveManager` 取值属性，`agent-resolve.manager.ts` 删掉方法、类型、`Session` 导入与 `modelManager` 取值属性。`AGENT_RUN_RESOLVE_KEYS` 的 FAKE_PUBLIC / PASS_THROUGH 是该文件原有欠账，未处理。

⑥ 负责人质疑运行期读 `getCurrentModelId`：核实后主模型解析本来就是「智能体 pin 优先、会话 `modelId` 兜底」（`ModelManager.queryBySession`），会话 `modelId` 只在新建会话时从工作区当前模型写入，这部分没错；错的是 `workspaceModelId`——运行期读出来只往子代理传，运行器 `AgentRunOptions.workspaceModelId` 只有声明没有任何读取，注释里的「压缩评估透传」早已过时，而它的读取失败会把整轮运行杀掉。整条搬运链删除：`runTurn` 不再读 `getCurrentModelId`（`persistentStateRepository` 取值属性随之删掉）、`ChildModelIds` 与 `ResolveChildModelIdResult` 类型删除、`resolveChildModel` 改为直接返回 `savedModelId` 字符串、`RunChildAgentOptions` / `AgentRunOptions` / 子 run 入参 / `subagent-tool` 的 `workspaceModelId` 字段全部删除。共 10 个文件，仍未提交。

⑦ `checkpointAnchorMessageId`：它只是刚落库的那条 user 消息的 id，全部用处都在 `if (hasInput)` 块内（capture 挂快照、拍失败时删掉这条消息），外层 `let … = undefined` 是旧残留，已改成块内 `const`。检查点不是按 step 记的：一轮只在 user 消息落库后、运行器起步前拍一次基线（给会话工作区文件补版本、把截断点写进消息行），它必须在智能体改文件之前拍，所以不能挪到 step 结束时。

⑧ 批注行号反查搬出核心（负责人拍板：这是界面侧的事，核心不该替它读文件）。核实过程里人家先说错一句「手机端拿不到原文」被纠正——预览组件 `FileMarkdownPreview` 的入参里一直有 `content`；真实原因是渲染坐标与源行号没有映射，核心此前在发送时拿 `originalText` 回源文件搜索补行号。改法：搜索逻辑搬到 `apps/mobile/src/lib/logic/vfs/file-annotate-source-lines.ts`（`FileAnnotateSourceLines.locate`），在 `FileMarkdownPreview.handleAddConfirm` 建草稿时就算好写进 `startLine/endLine`；核心 `runTurn` 删掉整段补算与 `offsetToSourceLine`、`vfsManager` 取值属性、`AnnotateDraft` 导入，`annotateAttachments` 直接等于 `annotateDrafts`；schema 注释改写成「划词建草稿时由 app 反查」。行号从「发送时快照」变成「划词时快照」，发送时每条批注少一次 VFS 读。旧的 core 批注补算测试在陈旧红集里未跟进。

⑨ `TextBlocks.fromText` 收进类（负责人拍板）：`TextBlock` 加静态方法 `fromText(text): MessageContent`，`api/model/message/text-blocks.ts` 删除，barrel 改为导出 `TextBlock`。脚本三趟迁移（单行双引号 import → 单引号/多行 import → 动态 `await import` 与 mock 键名），全仓 79 个文件；`apps/mobile/test-utils/core-shim.ts` 的导出改指 `content-block.js`。mobile 类型错误总数 439→437（都是无关的既有错误）。

⑩ 负责人问 `capture` 怎么不在管理器里实现：它本来就在 `MessageCheckpointManager.capture` 里，怪的是调用方——取值属性上手写了一份结构类型（登记表里该行类型本就是 `MessageCheckpointService`，`session-rollback` 同一依赖就是裸 `get`），以及给 `capture` / `delete` 套 `.catch`（`Transactional.execute` 自己已把异常转成 `Result.err`，全仓管理器只有这两处这么写）。两处都已去掉。

⑪ `MessageCheckpointService`（`api/service/message/port`）名不副实：没有任何 service 实现它，唯一实现就是管理器 `MessageCheckpointManager`，登记表几十个管理器行里只有这一行套了 Service 接口（违反 nm-tmp-rule 1.1）。按点评拆掉：`core-set.port.ts` 该行改标 `MessageCheckpointManager`（从 internal 导入类型，与其他行一致）；port 文件删除、`service/message` 出口撤掉该类型；手机端 `runtime.port.ts` / `create-mobile-runtime.ts` / `service-set.port.ts` 里的 `messageCheckpoint` 依赖与幽灵行名一并删除（启动时接线、全端无人取用）；core 测试 helpers 两处类型改引管理器类。`agent-runner-abort-rollback.test.ts:68` 的 `Pick<MessageCheckpointManager, "capture" | "release">` 报 `release` 不是管理器的键，是基线就有的陈旧测试错误。

⑫ 快照失败后「删掉刚追加的 user 消息」没必要：它是早年「无快照消息回滚会把工作区删光」那个真问题的补丁，而 `rollbackTo` 现在对 `snapshotVersion == null` 的消息只删消息、不动文件（空串才表示拍了但无版本），子代理路径落 user 消息也本来不拍快照。删除只剩坏处：多一次可能失败的写、还抹掉用户刚发的话。已改成拍失败就按失败收口、消息保留。

⑬ 运行时的 `AgentDefinitionValidator.validate`：它本是设计成写入门禁的，却只有运行时一个调用方，保存路径（`AgentManager.insert` / `updateByParams`）只查重名。读侧解码器已经覆盖形状与布局，运行时复查里只有「工具策略名单」一项真有意义。负责人拍板「定义合法性是 AgentManager 自己的数据约束，与跑一轮对话无关」：门禁挪进 `insert` / `updateByParams` 开头（`definition == null` 按 `AGENT_INVALID_SCHEMA` 拒绝，再跑完整 `validate`），运行时那段与两个导入删除。

⑭ 负责人问 `ChatAgentSession` 是何意味、为什么还组合了 manager。核实：它是运行器消费的会话端口 `AgentSession` 联合（`ChatAgentSession | EphemeralOverlayAgentSession | InMemoryAgentSession`）里的落盘实现，适配的是 `messageRuntimeService`（service，不是 manager）。意义有三：让运行器对落盘 / 不落盘覆盖层 / 内存三种会话一视同仁；把 sessionId 连同 workplaceScopeSessionId（子会话指向父会话）绑进对象，运行器全程不用传会话 id；`list()` 带 SQL 层 `hidden = false` 过滤的优化。三个单行方法不是纯转手（绑定了 sessionId）。可议之处：适配器却放在 `manager/agent/` 且叫 `.manager.ts`，而第三个兄弟 `agent-in-memory-session.ts` 在 `component/agent/`，归属不一致；`ChatAgentSessionMessages` 窄切片签名照抄 service，疑似可由登记表类型推出（未核实）。只做评估，未改。

⑮ 负责人定性：`AgentSession` 联合是当初「做成独立 agent 框架」留下的设计，与 manager / service 架构冲突，内存 session 没人用。核实结果支持这个判断——生产里 `InMemoryAgentSession` 零真实引用（只在联合声明与一行注释里出现）；`EphemeralOverlayAgentSession` 只在 `persistMessages === false` 时构造（`agent-runner.manager.ts:174-177`），而唯一的生产调用方 `agent-turn.manager.ts:202` 写死 `persistMessages: true`，所以落库之外的两种会话在生产里都走不到。架构冲突有实据：`api/service/compaction-conditions` 的 service 与 port 反向 `import type { AgentSession }` 自 `internal/domain/manager/agent/chat-agent-session.manager.js`。测试面：`InMemoryAgentSession` 被 17 个测试文件引用（105 处），其中 14 个在基线上已因导入被删模块而起不来，仍活着的是 `agent-runner-observe`、`agent-runner-protocol-tagging`、`agent-session.test.ts`；overlay 只有 `test/architecture/constructor-form.test.ts` 提到。建议的拆法：删 `persistMessages` 选项与运行器里 9 处分支、删 overlay 与 in-memory 两个文件（共 129 行）、联合收成单一会话类型、压缩条件三处签名跟着改、`ChatAgentSession` 挪到 `component/agent/`；待定项是 3 个活测试怎么换成落库会话的测试替身（取决于 `CoreContainer` 有没有测试注入缝，动手前先核）。本轮只评估，未改。

⑯ 负责人拍板「都删吧，测试早过期了」，照做：
- 删三个文件：`manager/agent/ephemeral-overlay-agent-session.manager.ts`、`component/agent/agent-in-memory-session.ts`，以及盘点时新发现只被这两者引用的 `component/agent/agent-session-message.builder.ts`（`AgentSessionMessageBuilder`）。
- `AgentSession` 联合删除；运行器 `AgentRunOptions.session`、压缩条件 evaluator / service / port 三处签名全部收成 `ChatAgentSession`，`api/service/compaction-conditions` 反向引 manager 目录联合的那条 import 随之变成引 manager 类（仍在，但不再是「框架端口」）。
- 运行器删 `persistMessages` 选项与 9 处分支：会话固定取 `options.session`，压缩评估条件只剩 `compactionConditions != null`，用量记账与空回复占位的 `persistMessages` 条件去掉，相关注释改写；`agent-turn` 子会话入参里的 `persistMessages: true` 删除。
- `ChatAgentSession.hideRange` 删除：基线上就无人调用（压缩走 `run-compaction` 直调 `messages.updateHiddenRange`），窄切片 `ChatAgentSessionMessages` 同步去掉 `updateHiddenRange`。
- 测试删 17 个引用 `InMemoryAgentSession` 的文件（`test/agent` 下 15 个 + `test/service/agent/agent-runner-captured-block.test.ts` + `agent-session.test.ts`），其中 14 个基线即因导入被删模块起不来。架构测试 `constructor-form` 的值对象放行清单去掉 overlay，`domain-layer-direction` / `ctor-form-lib` 注释跟着改。
- 没做的：`ChatAgentSession` 挪到 `component/agent`（三个门禁基线按路径记键，挪动要重定基线）；`ChatAgentSession.list()` 的 `throw read.error`（`scripts/check-unwrap-throw.mjs` 第 c 条有记录在案的保留理由）。
- 过程教训：Git Bash 的 `/tmp` 里有以前会话留下的同名旧脚本，`node /tmp/<名>.cjs` 可能误跑旧脚本——临时脚本要用带随机后缀的新名字；`while read` 不加 `-r` 会吃掉路径里的反斜杠；Node 在 Windows 下 `require("/tmp/x")` 解析不到，要写相对路径。
- 验证：core 类型检查零错误、构建成功、`nm-style check --changed` PASS（hygiene 归零），branch 32、tmp-rule 34，mobile 零残留。架构测试 `constructor-form` 用 `node:test`，TAP 输出两条例行均 ok。改动未提交，累计 103 个文件（其中删除 22）。

⑰ 负责人追问 `ChatAgentSession`「怎么还在、封装还有啥意义、引用的还是 Service」。核实：联合拆掉后它只剩「一个 sessionId + 三个转手 + 一处带 SQL 过滤的 list」；构造参数 `workplaceScopeSessionId` / `kkvScopeSessionId` 在全部生产代码零读取（唯一读者是上一步删掉的两个空壳会话）；压缩条件链路 `shouldRequestCompaction(session, …)` 一路传到触发器，唯一用途是 `VisibleFloorTrigger` 在缺 `visibleMessageCount` 时的兜底 `session.list()`，而唯一调用方运行器每次都传条数。于是整类删除：
- `chat-agent-session.manager.ts` 删除（manager 层文件取 service 的反向依赖随之消失）。
- 运行器 `AgentRunOptions.session` 入参删除；加 `messageManager` 取值属性，`append` ×3 / `updateByParams` ×2 直接调 `this.messageManager.*(sessionId, …)`；每 step 的可见消息读改成 `queryByParams({sessionId, hidden:false})` 失败即 `finishRunFailure`（Either，不再 `throw read.error`）。
- 流式行合并器改收 `AgentStreamRowMessages` 切片（签名同 MessageManager），会话 id 从已有的 `logContext.sessionId` 取。
- 压缩条件：service / port / evaluator 的 `shouldRequestCompaction(evaluation)`、`CompactionConditionTrigger.shouldTrigger(evaluation)`、三个触发器全部去掉 session 参数；`CompactionTriggerSession` 接口删除；`CompactionEvaluationContext.visibleMessageCount` 改必填。
- `agent-turn`：两处 `new ChatAgentSession` 与 `session:` 入参删除；子会话落 user 消息改 `this.messageManager.append(childSessionId, …)`；`RunChildAgentArgs.parentSessionId` 字段与闭包里的传参删除（已无读者）。
- 登记/脚本：`constructor-form` 值对象放行清单清空；`domain-layer-direction` 注释更新；`scripts/check-unwrap-throw.mjs` 第 c 条（指向两个早已不存在的文件）删除；触发器相关注释更新。
- 测试：`run-compaction.test` 与 `llm-result-extra.test` 里把 `ChatAgentSession` 当落库工具用的两处改成 `messageManager.append`；`subsession-workspace-isolation.test` 删掉断言死作用域 id 语义的 T-SS-2 整段与 T-SS-8 的一条装配层用例；`token-ratio-trigger.test` 删一行失效 import。
- 验证（含基线对比）：core 类型检查零错误、构建成功、`nm-style check --changed` PASS，branch 32、tmp-rule 34，mobile 类型错误 437 与基线持平。`run-compaction` 7/7（中途人家把辅助函数里的 `ctx` 写出作用域弄红过一次，已修）；`constructor-form` 4/4；`llm-result-extra` 17/19、`subsession` 2/8（删了 3 条原本通过的死语义用例，6 条红的与基线相同）、`domain-layer-direction` 24/25、`token-ratio` 0/6——后四个的红都是基线既有（其他测试文件还在导入已删的 abort-scope / serialization-decode / register-builtin-tools；夹具 `agent not found: extra-agent`），与人家的改动无关。改动未提交，累计 109 个文件（删除 23）。
- 过程教训：批量脚本先按「从后往前删」的循环跑过一遍，再用同一份行号去校验前面的块，打印出来的是挪位后的内容，被它骗了两次——校验和修改要分两遍，校验要在任何删除之前做。

user:
未知也有 UNKNOWN 码，为什么还要 throw？那只能说明当初没做好。electron 端已经移除了，「IPC 入口壳兜住」不成立。abort 就是终止 handler，一个 promise 崩了就得把其他的一起终止，catch 完走 abort 处理不就行了？

assistant:
核实结果，负责人三条基本成立。① `AppErrorOps.fromUnknown` 早就有（任意抛出值包成 `INFRA_UNEXPECTED_ERROR`），core 里十多处都在用它把未知异常转成 `Result.err`；运行器 `:323` 与外层 `:332` 的 `throw e` 是少数残留，依据是当初为桌面 IPC 与 CLI 设计的转码矩阵「未知 throw」行。② `apps/` 下现在只剩 `mobile`，desktop 已删，注释里的「由 IPC 入口壳收口」指向的东西不存在了；这轮没有定位到移动端发送链路上现在是谁在接这个 reject，改之前要补查（可能是未处理 rejection）。③ 这里的 `abort()` 是协作式停止请求（置 stopped、转发给内层在途请求、唤醒等待），不是清理例程；循环已经在 catch 里退出了再调 abort 没有任何作用，而且把崩溃记成 cancelled 会让界面不报错。但负责人的本意——取消、崩溃、正常结束共用同一个终止例程、由它恰好发一条终态——是对的，运行器内部其实已经是这个形状，唯一的毛病是外层也发终态。失败时子运行不需要额外终止：它们在循环里是被内联 await 的，父运行失败时没有子运行还在跑；流式行停止与 KKV 失效在 `finishRunFailure` 里。结论：哨兵可删、残留 throw 可改成 `Result.err(AppErrorOps.fromUnknown(e))`，方向是让终态只有一个发出方。仍未改代码。
