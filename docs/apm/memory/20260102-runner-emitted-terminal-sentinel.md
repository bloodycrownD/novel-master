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

⑱ 负责人拍板「先提交吧」：本次会话的全部改动（①–⑰）以一个提交落下——`9893e2b2f refactor(agent): 终态改为单一发出方并删掉会话多态、ChatAgentSession；前奏失败全走 Either`，109 个文件、+640 / −7574，分支 `novel-master-version2-update`，未推送。提交说明按「运行生命周期 / 会话多态 / 其他清理 / 测试与登记」四段列了要点。

⑲ 负责人点评 `runner.run`「有点抽象，各种闭包，先内联到 turn manager，方便简化和 CR」。做法与结果：
- `DefaultAgentRunner`（954 行）整体并进 `AgentTurnManager`：`run` 改 private；`runLoop` 按 hygiene 的 INLINE_CANDIDATE 判定直接内联进 `run` 里的 `Promise.resolve().then(async () => {…})`（662 行）；模块级常量（重试参数、`VISIBLE_STREAM_EVENT_TYPES`）、`RunStop` / `AgentRunOptions` / `AgentRunHandle` 类型、静态类 `AgentRunner.wrapStreamForBus` 搬到 `agent-turn.manager.ts` 顶部；取值属性并入（`eventBus` / `messageManager` 已有，运行器的 `preferences` 与 turn 的 `persistentPreferences` 是同一行，统一用后者）；两份 import 用脚本按模块合并成单行。日志通道统一为 `agent.turn`（原 `agent.runner`）。
- `agent-runner.manager.ts` 删除；登记表 `agentRunner` 行（`core-rows.ts` 工厂、`core-set.port.ts` 字段）删除；`api/service/agent/port/agent-runner.port.ts`（`AgentRunnerPort`，零消费者、注释还停在早已不存在的 `new DefaultAgentRunner(...)` 装配点）删除。`agent-turn.manager.ts` 从 432 行变 1321 行。
- 基线：三份按路径记键的门禁基线（tmp-rule / branch / throw-audit）只搬了 5 条键（旧路径 → 新路径，理由原样保留）。**不要用 `--write-baseline` 整体重写**：试过一次，它会把全仓现存未登记项（含与本次无关的）一起烤进基线、同时销掉早已消失文件的旧账，等于替负责人销账；已还原改手工搬键。一个坑：工具给箭头函数起名按「赋给哪个变量」，`result` 那个承诺的名字决定发布点的符号名（`#runLoop` → `#run` → `#result`）。
- 工具误报一则：hygiene 把「直接挂在对象字面量里的函数」当成导出命名空间的成员（`hygiene.ts:744`）。`run` 原本 `return { result: Promise.resolve().then(async () => {…}), abort }`，循环里三个闭包因此被判 `DEAD`；把 `result` 提到字面量外面（`const result = …; return { result, abort }`）后判定恢复，且写法更顺。
- 验证：core 类型检查零错误、构建成功、`nm-style check --changed` PASS，branch 32 / tmp-rule 34 / throw-audit PASS 与此前持平，mobile 类型错误 437 不变。测试逐文件与基线一致：`agent-runner-stream-bus` 6/6（import 改指 agent-turn）、`cli-run-agent-turn-parity` 2/3、`run-agent-turn-project-agent` 0/2、`constructor-form` 4/4、`domain-layer-direction` 24/25、`workplace-block-capture-allowlist` 1/2（清单里的路径改指 agent-turn）、`run-compaction` 7/7。
- 遗留与下一步：① 两个服务层测试（parity / project-agent）仍靠 `registerInternalRow("agentRunner", 桩)` 隔开循环，这个缝随行一起没了，`CoreSet["agentRunner"]` 在测试类型检查里已不存在——它们在基线上就是半红 / 全红，是否重建接缝或删除待负责人定；② 内联只是第一步，负责人要的「简化 + CR」还没做：`run` 现在是一个约 700 行的方法，里面的闭包（`failBeforeStart` / `handleAbort` / `finishRunFailure` / 流式行 `settle` / 重试与观测）和 `finishRunFailure` 发终态的分支都值得逐段过；③ `apps/mobile/.../session-stream-unit-manager.port.ts:200` 的注释还提到 `AgentRunOptions`（只是注释）。改动未提交，13 个文件（删除 2）。

user:
未知也有 UNKNOWN 码，为什么还要 throw？那只能说明当初没做好。electron 端已经移除了，「IPC 入口壳兜住」不成立。abort 就是终止 handler，一个 promise 崩了就得把其他的一起终止，catch 完走 abort 处理不就行了？

assistant:
核实结果，负责人三条基本成立。① `AppErrorOps.fromUnknown` 早就有（任意抛出值包成 `INFRA_UNEXPECTED_ERROR`），core 里十多处都在用它把未知异常转成 `Result.err`；运行器 `:323` 与外层 `:332` 的 `throw e` 是少数残留，依据是当初为桌面 IPC 与 CLI 设计的转码矩阵「未知 throw」行。② `apps/` 下现在只剩 `mobile`，desktop 已删，注释里的「由 IPC 入口壳收口」指向的东西不存在了；这轮没有定位到移动端发送链路上现在是谁在接这个 reject，改之前要补查（可能是未处理 rejection）。③ 这里的 `abort()` 是协作式停止请求（置 stopped、转发给内层在途请求、唤醒等待），不是清理例程；循环已经在 catch 里退出了再调 abort 没有任何作用，而且把崩溃记成 cancelled 会让界面不报错。但负责人的本意——取消、崩溃、正常结束共用同一个终止例程、由它恰好发一条终态——是对的，运行器内部其实已经是这个形状，唯一的毛病是外层也发终态。失败时子运行不需要额外终止：它们在循环里是被内联 await 的，父运行失败时没有子运行还在跑；流式行停止与 KKV 失效在 `finishRunFailure` 里。结论：哨兵可删、残留 throw 可改成 `Result.err(AppErrorOps.fromUnknown(e))`，方向是让终态只有一个发出方。仍未改代码。

user:
运行器的 run 方法太抽象、全是闭包，先内联到 turn manager 里方便简化和 CR；之后参数包也没必要了，都在一个类里，先简化一遍。

assistant:
两步都做了（未提交）。

1. 内联：`DefaultAgentRunner` 的 `run` / `runLoop`、模块级常量与类型、静态类 `AgentRunner.wrapStreamForBus` 全部并进 `AgentTurnManager`（`agent-turn.manager.ts`）；`runLoop` 按门禁判定直接并进 `run` 的承诺正文。删 `agent-runner.manager.ts`、登记表 `agentRunner` 行、零消费者的 `agent-runner.port.ts`。日志通道合成 `agent.turn`，`preferences` 与 `persistentPreferences` 合一。
2. 简化 `AgentRunOptions`：三个死开关（`includeCompactionOrchestrator` / `publishRunLifecycle` / `onStream`，两个调用点都传 true 或不传）删除，跟着拆掉 7 层 `publishRunLifecycle` 的 if 壳和 1 层 `compactionConditions != null` 的壳；接口只剩 definition / sessionId / projectId / savedModelId / stream / taskWiring? / maxSteps?。主会话调用点删掉守着「异步读权重」的第二个按停检查（那段异步早已不存在），子会话入参瘦身。

验证：core 类型检查零错误、构建成功、nm-style PASS、branch 32、tmp-rule 34、throw-audit PASS、mobile 类型错误 437 持平；`agent-runner-stream-bus` 6/6、`run-compaction` 7/7、`constructor-form` 4/4，均与基线一致。

教训（都写进了操作方式）：
- **未提交的改动面前不要写 `git checkout -- <file>`**：人家为了「确保干净起点」顺手一句，把未提交的 1321 行合并成果还原回了 432 行，只能从提交取回运行器文件重跑合并脚本重建。还原类命令只在对「自己本轮造出来的临时状态」时用。
- 门禁基线按文件路径记键：整体重写会把全仓现存未登记项（含与本次无关的）烤进基线、销掉旧账，不能这么做；只手工搬「旧路径 → 新路径」的键，理由原样保留。
- 本包测试不用 vitest（没有别名配置，会报 Cannot find package），要用 `node scripts/run-tests.mjs <文件或 --dir>`。
- 批量改写脚本：先落盘再接下一步，别靠内存里的中间结果；写完立刻类型检查，脚本常犯的是「拆壳少删一行右括号」「替换时多算一层缩进」「插入新行忘删旧行」。

下一步：`run` 现在是七百来行的方法，`failBeforeStart` / `handleAbort` / `finishRunFailure` / 流式行收口 / 重试与观测是后续逐段简化的对象；两个靠假 `agentRunner` 行隔开循环的服务层测试（`cli-run-agent-turn-parity`、`run-agent-turn-project-agent`）接缝已消失，删或重建待负责人定。

user:
`taskWiring` 里那三个闭包有屁用？又不是拿不到这个 repo / manager。

assistant:
确实没用，删了（未提交）。消费方 `SubagentTool` 继承 `BaseManager`、自带 `container`，而 `agentTurnManager` 本身就是登记表里的一行（`core-set.port.ts`），所以三个闭包包着的全是工具自己拿得到的东西：

- `isSessionRunActive` → 工具里直接 `this.sessionRunRepository.queryRunById(id) != null`（新增取值属性）；
- `runChildAgent` → `this.agentTurnManager.runChildAgent({def, agentId, childSessionId, opts})`（新增取值属性，调用时才取，构造期不成环）；
- `resolveChildModelId` → 搬进工具后只剩一个调用点，按门禁内联：`def.model ?? subagent.savedModelId`，为空报 `AGENT_MODEL_NOT_SET`（错误 key 走 descriptor）；
- `depth` 恒为 0（子运行名单摘了 task，从不传上下文；常量注释自己写着「已被 registry 层 deny，双保险」），连同递归上限检查一起删。

`TaskRunWiring`（闭包包）改成纯数据 `TaskRunContext { savedModelId }`，沿途字段名 `taskWiring` → `taskContext`（agent-turn / agent.manager / prompt-input / tool-context）。只有父运行的 `savedModelId` 是工具算不出来、必须当数据传的。branch 门禁基线做了一条键的对换（旧递归上限检查 → 新模型为空检查）。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 34、mobile 437；run-compaction 7/7、agent-runner-stream-bus 6/6、constructor-form 4/4、domain-layer-direction 24/25（与基线一致）。`test/tool` 下六个 subagent 测试在基线上就是死的（文件级加载失败），没有跟改。

教训：批量脚本的校验条件要先把现场逐行打出来再写，别凭记忆数行——这一轮连续七八次被「空行位置 / 行数」拦下（好在都是校验拦下、没写坏文件）。`sed` 改脚本自身时替换串里别带 `|`，用 node 打补丁更稳。

user:
`runInput` 干嘛不把完整 session 传过去？非得取出来给，然后缺的信息又重新查。

assistant:
改成传整个对象了（未提交）。查实的问题：`run` 只收 sessionId / projectId，每一步调 `promptInput.build(sessionId)` 时它按 id 把会话行重查一遍、再按 agentId 把定义重新解析一遍——两样前奏里都有现成的。

- `AgentRunOptions` 的 `sessionId` / `projectId` 换成 `session: Session`，主 / 子两个调用点直接传手里的会话对象；`run` 内部只做 `const { id: sessionId, projectId } = session` 的本地别名。
- `build(session, agentStepIndex?, options?: { taskContext?, definition? })`：不再查会话行，`sessionRepository` 取值属性删除。定义是可选入参：运行侧每步把前奏解析好的快照传进来；读侧三处（预览 / 提示词用量 / 会话用量）不传，`build` 按会话 agentId 解析一次，没配智能体按 `CHAT_NOT_FOUND`（未配置）报错。选可选入参而不是必填，是因为三个读侧管理器都没有 agentManager 依赖，必填会把「没配智能体就报错」抄三遍。
- `Result.ok / Result.err` 各只收一个类型参数，别照 `Result<T, E>` 的顺序写两个。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 34、mobile 437；run-compaction 7/7、agent-runner-stream-bus 6/6、constructor-form 4/4、domain-layer-direction 24/25（基线一致）。

user:
`RunChildAgentOptions` 乃至 `runChildAgent` 基本都冗余：先建好子会话（父会话、agent、模型都设好）再直接 `submitRun` 没有任何区别吧？

assistant:
评估结论：结构上成立，可以删，但有两处真实差异要先拍板（本轮未动 runChildAgent）。

逐项对比过：`runChildAgent` = 查子会话 → 两道按停检查 → 把 agentId / modelId 绑到会话行 → 落一条带附件的 user 消息 → 读「子代理流式」偏好 → `run`。其中按停检查 `submitRun` 有同款更全的；空输入规则、附件落库、`maxSteps` 两条路一样；父子级联按停不在它身上，是 task 工具自己握着子请求、被按停时转发 `abort()`。

真实差异：
1. **检查点**：`submitRun` 会给 user 消息拍基线快照，而 `capture` 按 `sessionWorkplace(projectId, sessionId)` 取根——子会话用的是父会话的工作区，拍到的是一个它根本不用的子会话键根，没意义。改走 `submitRun` 应加一条「子会话（parentSessionId != null）不拍」。
2. **流式开关**：子运行读的是独立偏好 `getSubagentStreamEnabled`，`submitRun` 读的是主开关 `getLlmStreamEnabled`。要么放弃这个独立偏好，要么给 `submitRun` 加一个流式来源的入参。
3. 绑定动作（agentId、modelId = 子 pin → 父 savedModelId）要从 `runChildAgent` 挪到 task 工具建子会话 / 续用子会话那一步——续用时现在每次重绑以跟随父模型，挪过去要保留。

顺手修的：主会话路径里「检查点②」与「检查点①」之间已没有任何 await（校验和接线都删了），永远命中不了，连同重复段删除。

user:
删。而且删了之后 `private run(options: AgentRunOptions)` 可以直接内联，都不需要传参数了，更方便审查。

assistant:
两步都做了（未提交，累计 22 个文件，`agent-turn.manager.ts` 降到 1061 行）。

第一步，删 `runChildAgent`：
- `runChildAgent` 方法、`RunChildAgentArgs`、`RunChildAgentOptions`（后者定义在 tool-context.ts）全删。
- task 工具改成：`sessionRepository.updateById(childSessionId, { agentId, modelId: childModelId, updatedAtMs })` 绑定会话行（新建和续用都走这一处，续用据此跟随父运行当前模型）→ `hold(agentTurnManager.submitRun(childSessionId, new UserInput(prompt, attachments)))`。
- `submitRun`（runTurn）补两条：子会话（`parentSessionId != null`）不拍基线检查点（capture 按子会话 id 取根，拍到的是它不用的根）；流式开关按「子会话读 `getSubagentStreamEnabled`、主会话读 `getLlmStreamEnabled`」一行三元选择——独立偏好在手机端有真实开关（ChatConfigScreen），没有删，功能不变。

第二步，内联 `run`：
- 停止状态（`stopped / inner / wake` 与 `RunStop`）和 `abort` 监听落在 `runTurn` 里，紧跟前奏的最后一道按停检查；正文作为**不带参数的异步箭头函数体**落在调用点，`Result → Outcome` 的三行映射紧跟其后。`AgentRunOptions`、`AgentRunHandle` 删除。
- 正文里两处旧入参引用改掉：`maxSteps` 直接取 `definition.runtime?.maxSteps ?? 默认`；`promptInput.build` 的 `taskContext` 按 `session.parentSessionId == null` 给（主会话才有 task 工具）。
- 正文仍交回 `Result`、有十几处 `return finishRunFailure(...)`——改成直接交回 Outcome 是下一轮正文简化的活，这次保持行为原样。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 34、throw-audit PASS、mobile 437；run-compaction 7/7、agent-runner-stream-bus 6/6、constructor-form 4/4、domain-layer-direction 24/25（基线一致）。全仓 `runChildAgent / RunChildAgent* / AgentRunOptions / AgentRunHandle` 零残留（含三处注释）。

行为上的小变化（如实）：以前 task 的 prompt 是纯空白时子运行会带着空历史照跑，现在走 `submitRun` 的空输入规则会报 `AGENT_MESSAGE_EMPTY`（schema 已 `minLength: 1`，只有纯空白能漏到这里）。

user:
清理下过期的注释，然后可以提交。

assistant:
清了 22 处过期注释（agent-turn.manager.ts 13 处，另 9 处散在 core-rows / core-set.port / prompt-input / run-compaction / tool-context / tool-use-workspace-mutation-policy / 手机端的流单元端口 / stream-bus 测试）：去掉运行器、desktop refcount、已删的「检查点②」、backfill、搬迁来历等说法，只留「现在为什么这样」。注释改写只动注释行、逐行核对原文后替换。

提交：`6d04144c8`（refactor(agent): 运行器并进 AgentTurnManager 并内联 run；删 runChildAgent 与 task 闭包接线，子运行改走 submitRun），22 个文件、+1040/−1347，未推送。提交说明起初误把上一次提交里的 TextBlocks 改动列了进来，amend 改正。

教训：写提交说明前先 `git show --stat` 对照本次实际内容，别凭会话记忆列条目。

user:
`let stopped / inner / wake` 加 `RunStop` 这是啥？既然主循环不直接看 `signal.aborted`，为什么不复用外面的 signal、要重复搞一个状态机？删除吧。

assistant:
先解释了它是什么：一轮运行（= 一个 `submitRun` = 唯一一个按步数走的 react loop，一步 = 一次模型请求 + 工具执行）的停止信号。三成员：`isStopped()` 十处检查点；`hold()` 把当前内层请求接到信号上（三处：提示词组装 / 模型请求 / 并行工具）；`wait()` 重试退避的可中断等待（一处）。

评估结论：`stopped` 布尔是 `signal.aborted` 的影子——它是「独立运行器拿不到 AbortSignal」时代的遗物，内联后前提没了。`hold` / `wait` 是信号给不了的能力，但只是信号的纯函数，不需要 `inner` / `wake` 槽位。

删除（未提交，`agent-turn.manager.ts` 降到 1010 行）：
- 十处 `stop.isStopped()` → `signal.aborted`；
- 三处 `stop.hold(x)` 就地写成「`signal.addEventListener("abort", x.abort, { once: true })` + `x.result.then(() => removeEventListener)`」——按 `nm-inflight-rule` §1.3 / §1.4：不手搓布尔+内层槽+hold，也不往 `InFlightRequest` 或 common 加通用助手（我最初提的「放进 api/common/cancel」被规范否掉）。落定后解绑是为了不让监听在长运行里累积（Node 对 AbortSignal 超 10 个监听会告警）。两个握住站点与前一检查点之间都没有 await，所以不必在挂之前再看信号；
- `stop.wait(ms)` 就地写成可中断的 Promise 定时器；
- `RunStop` 接口与 24 行状态机删除，`runTurn` 中间那段没了。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 34、throw-audit PASS；四个活测试与基线一致。规范要求的「起工前 / 跑到一半 / 完成后再按停」三条测试没法补——主循环的测试在基线上就是死的。

user:
`const runResult = await (async (): Promise<Result<…>> => { … })();` 这个闭包立即函数是何意味？应该直接拆出来吧。

assistant:
是上一轮内联 `run` 时留下的壳：只去了参数、正文照搬，于是多了一层「定义完立刻调用」的异步箭头。已拆成私有方法 `runLoop(params: RunLoopParams)`（未提交，`agent-turn.manager.ts` 1025 行）：

- `RunLoopParams { session, definition, savedModelId, stream, signal }`——五个入参按规范收成参数对象（>4 参），传的是整个会话对象；
- 正文原样搬进去（整体减一层缩进，`handleAbort` 上方那几行本来就错位三个空格的文档注释顺手对齐），方法开头自己解出 `sessionId / projectId`；
- `runTurn` 尾部只剩 `await this.runLoop({…})` 加 `Result → Outcome` 的三行映射；
- 方法带 `keep-public`，理由是它有自己的运行级状态（停止原因、末次回复、流式行收尾、用量基线、死循环检测器）。

tmp-rule 基线做了一条键对换（STARTED 发布点 `#result` → `#runLoop`）。前奏那条 FINISHED 发布和 `parallelResults` 的长三元是本轮之前就未登记的存量，没碰。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 33（比之前少一）、throw-audit PASS；四个活测试与基线一致。

教训（又犯）：给脚本打补丁时用 indexOf 截区间，把中间一行定义一起吃掉了——第二次了。以后脚本出错就整份重写，不打补丁。

用户中途纠正：让人家不要立即调用函数，不是让人家拆私有方法——要的是内联（平铺进 runTurn）。

assistant:
改平铺了（未提交，`agent-turn.manager.ts` 999 行）：`runLoop` 方法与 `RunLoopParams` 删除，正文直接落在 `runTurn` 里（前奏最后一道按停检查之后），不再有任何包装。平铺的前提是正文里的 `return` 直接交回 Outcome，只动了四处：`failBeforeStart` 改回 `new Failed(error)`；`finishRunFailure` 的取消分支回 `Cancelled("user-stop")`、失败分支回 `new Failed(AppErrorOps.fromUnknown(e))`；正文最后一句直接 `new Completed({ stop: stopReason, last })`（类型系统证明落出循环时 `stopReason` 不可能是 cancelled——取消路径都从收尾闭包走了，所以原映射里的那个条件是多余的）。十几处 `return finishRunFailure(...)` 一字未改。原尾部的 `Result → Outcome` 映射随之删除。

tmp-rule 基线里 `#runLoop` 那条键成了死键，已删。验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 33、throw-audit PASS；四个活测试与基线一致。

教训：① 用户说「不要理解函数 / 拆出来」在这个上下文里指的是**去掉包装、平铺**，不是抽方法——前面整段对话的主题就是内联，应该顺着主题理解；② 脚本连续出错（缩进方向反、预期数量写错、const 赋值、删多数一行把类右括号吃掉）——每次校验都拦住了写坏，但最终那次多数一行是真写坏了，靠类型检查抓回。删区间前先把区间首尾行打印出来。

用户：
```ts
const compactionConditions = CoreContainer.get("compactionConditionsService");
```
getter 写法，而且不应该依赖 Service，应该依赖 manager。

assistant:
改了（未提交）。评估逻辑从 service 搬进管理器：

- `CompactionConditionEvaluator` 原本只是个接口（注释里说的「评估器本体装配在工厂」从没落到管理器层），现在换成真正的管理器类（`internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.ts`），装 `shouldRequestCompaction` 与 `getHideStartDepth`；三个触发器类（composite / token-ratio / visible-floor，都只有配置加一步判断）折平进这个方法，文件删除。登记表新增 `compactionConditionEvaluator` 行。判断顺序与原 OR 组合逐项等价（token 占比先、错误即返回、命中即真，再看可见条数）。
- `DefaultCompactionConditionsService` 与端口类型只剩 `getConditions / setConditions`（手机端设置页用）。
- `agent-turn`：主循环里六处内联 `CoreContainer.get` 全改取值属性（compactionConditionEvaluator / compactionOps / promptBuilder / llmExport / orphanToolResults）；压缩那段「先取 messageRuntimeService、判空、再取 compactionOps、assert」的绕路删掉——CompactionOps 自己在类内取消息。
- 手动压缩管理器改取 `compactionConditionEvaluator` 行。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 33、throw-audit 通过；分层守卫 24/1、服务层边界 9/0（比基线多绿一条：顺手删了上次提交遗留的失效放行条目 `core-set.port.ts -> message-checkpoint.port.js`）、constructor-form 4/4、runtime-contract 7/7；手机端类型错误 437 与基线一致。

教训：
1. **查消费方要连方法名一起查，不能只查行名。** 这次只搜了 `compactionConditionsService`，漏了手机端仓储 `compaction-conditions.repository.ts` 逐字转调 `shouldRequestCompaction / getHideStartDepth`，到手机端类型检查才暴露。好在手机端对这两个方法只有转调、没有真实调用方（死转手），直接删了转调即可。
2. **管理器目录不能带类型导入去引别的功能的管理器**（分层守卫对 type-only 也不豁免，跨功能 manager→manager 要登记欠账）。登记表能推出类型时不要写返回类型标注，导入就没了。
3. 分层守卫的服务层边界清单「账内失效也红」：删一个被放行的文件时要同步删放行条目。上次提交漏了。
4. 新出现的守卫 / 单调用点公开方法会被 nm-style 判为新增，要么按规范改写、要么带 `keep-branch` / `keep-public` 说明理由。
5. 手机端两个测试（`manual-compaction.test.ts`、`use-chat-tab-message-actions-compaction.test.ts`）靠往核心行上挂 `getHideStartDepth` 假件驱动手动压缩，行名改了要跟着改挂 `compactionConditionEvaluator`；内部行的键过不了公开类型，加 `as never`（同文件第 61 行挂 `compactionOps` 基线上就是同样的错）。这两个测试在基线上就是死的（`test-utils/core-shim.ts` 引用的 `abort-registry.js` 早已不存在），假件接没接上没法用运行验证。
6. 又一次「删区间少数一行」：删手机端仓储的两个方法时按 3 行删、实际每个是 4 行，留下两个孤立的花括号——核心的类型检查管不到手机端所以没报，靠回读文件尾发现。删之前先把区间首尾打印出来。

用户：`failBeforeStart` 闭包直接内联，像其他失败处理一样。

assistant:
内联了（未提交）。主循环起步前五处已知失败（模型查不到 / 模型已关闭 / 服务商查不到 / 服务商不存在 / 密钥取不到）各写成两行：`bus.publish(EVENT_AGENT_RUN_FAILED, { sessionId, projectId, runId: "", error: X.message })` + `return new Failed(X)`；错误要现构造的两处先落 `const failure`，与前奏里的写法一致。闭包定义、它的文档注释与 `keep-tmp-rule` 豁免一并删除，两处提到它的注释改掉。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 33、throw-audit 通过；`run-compaction` 7/7、`agent-runner-stream-bus` 6/6、`constructor-form` 4/4。

备注：`finishRunFailure`（主循环内的失败收尾，带流式行冲刷与终态发布）本轮没动——用户只点了 `failBeforeStart`。它有十几处调用且带清理动作，是否同样内联留给用户定。

用户：改成 ensure 的写法（贴了 `found.ensure((row) => row != null, new AppError(...))` 的范例）；中途纠正——范例是分两步写的，不要用括号包 await。

assistant:
模型与服务商两处「查失败 / 查不到」用 `ensure` 合成一道（未提交）：

```ts
const modelFound = await this.modelRepository.queryById({ id: savedModelId, enabled: true });
const savedModelFound = modelFound.ensure((row) => row != null, new AppError("PROVIDER_MODEL_UNAVAILABLE", { … }));
if (!savedModelFound.ok) { bus.publish(FAILED…); return new Failed(savedModelFound.error); }
```

第一版人家写成了 `(await …).ensure(…)` 括号包 await 的形态，用户纠正后改成两步：先 `await` 落一个变量，下一行再 `ensure`。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 33、throw-audit 通过；`run-compaction` 7/7、`agent-runner-stream-bus` 6/6。

规则（给以后）：这个仓库里 `await` 不用括号包裹再链式调用；要在一个 `await` 的结果上调方法，先落变量，下一步再调。用户贴的范例代码要照着它的**写法形态**来，不只照着它的 API。

用户：ProviderManager 的封装有问题，查 Provider 的时候应该直接回填 API key，不该让调用方自己回填。

assistant:
核了调用面后这样改（未提交）：

- `queryById` 是通用的「服务商行」查询，调用方有手机端编辑页（4 处）、模型管理器的存在性检查（2 处）、删除前校验——密钥明文不能回填进它，否则会漏到这些地方。所以不加在 `queryById` 上。
- 新增 `ProviderManager.queryWithApiKey(id)`：一次交回 `{ provider, apiKey }`，密钥取法不变（自己保存的优先，没有再按内置编号取内置默认密钥，都没有报 `PROVIDER_API_KEY_NOT_SET`）。只做第二步的 `queryApiKeyByProvider` 删除。
- `agent-turn`：服务商 + 密钥两次查询、三个分支收成一次查询、一个分支；顺带去掉了重复的 `.ensure(… PROVIDER_NOT_FOUND)`——`queryById` 自己已经把「查不到」转成这个错。
- `model-fetch`：同样收成一次查询，`.then` 里不再有 `await`，嵌套三层收平成「失败早返回 + 正常路径」。
- `queryById` 本体换成 `ensure` 两步写法。
- 测试：`test/provider/resolve-provider-api-key.test.ts` 是活的（8 条），专门钉密钥解析三条规则；把那 4 条迁到 `queryWithApiKey`（假件里要登记服务商行，因为现在按 id 查），补一条「服务商行不存在 → PROVIDER_NOT_FOUND」，9/9。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 33、throw-audit 通过。

查消费方时的收获：这次方法名的全仓搜索连测试目录一起搜了，所以没漏（上一轮漏手机端就是因为只搜了行名、没搜测试）。

用户（三问）：① `toModelThinkingParams` 那段为什么写这么绕，直接传 savedModel 和 provider 不就好了；② `vendorModelId.includes("gemini-3")`——Gemini 4 出来后是不是有问题，要求上网查；③ 这玩意不是 component 吗，怎么放到 model 了。

assistant:
三件都改了（未提交）。

**② 是真 bug（已查官方文档证实）。** 来源：Gemini 官方文档 https://docs.cloud.google.com/gemini/platform/models/capabilities/thinking 与 Firebase AI Logic 的 thinking 页（2026-12-18 更新）。原文要点：Gemini 3 及以后用 `thinking_level`；`thinking_budget`「is deprecated for Gemini 3 and later models」，在 Gemini Argon and later 上「returns a `400: INVALID_ARGUMENT` error」，并且「Gemini 4.x models do not support thinking budget」。Gemini 4 一代：Hydrogen / Helium / Neon / Argon / Carbon（含 cyber 变体）。所以原判断只认 `gemini-3`，用户选 Gemini 4 且思考档位非 off 时发的是 thinkingBudget，请求直接 400（档位 off 时不带 thinkingConfig，反而不报错，所以一直没暴露）。修法：按模型 id 里的主版本号分代（`/gemini-(\d+)/`，主版本 ≥ 3 走 thinkingLevel，否则走 2.5 的 thinkingBudget；认不出版本号的按旧口径）。档位本身没问题：文档列出的 Gemini 4 与 3.x 模型都支持 low / medium / high（4 代另有 minimal / xhigh，本应用的档位没有）。另：3 代起思考不能真正关闭，off 只是不带配置、用模型默认档。

**① 签名改成 `toModelThinkingParams(model, provider)`**，入参按结构收窄（`vendorModelId` + `settings.thinkingLevel / sampling`；`protocol`），agent-turn 里那五行（取档位、判 off、再调）收成一行——函数自己本来就处理 off。

**③ 挪到 component**：`internal/domain/component/provider/thinking-level-presets.mapper.ts`（component 的命名惯例是「类别.角色.ts」）。model 层只放数据形状，这是带分支的映射逻辑，该在 component。引用它的 3 个活测试（共 16 条）改了 import，并各加一个四参便捷入口 `resolve(...)` 把旧的调用形态装进新签名；补 4 条分代用例，现在 20 条全过。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 33、throw-audit 通过；分层 24/1、服务层边界 9/0、constructor-form 4/4；`thinking-level-presets` 10/10、`anthropic-max-tokens-budget` 4/4、`resolve-thinking-wire` 6/6、`resolve-provider-api-key` 9/9。

待用户知悉：`resolve-thinking-wire.ts`、`model-settings-from-json.ts` 等几个带逻辑的文件也还住在 model/provider 下，这次只挪了被点名的这一个。

用户（一轮多点）：① `if (this.persistentPreferences != null)` 很莫名其妙——DI 注入不会为 null，日志写成一行；② `getThinkingContextEnabled` 默认改成开启；③ `toModelThinkingParams` 的入参类型复用现有的，别自己拼；④ 预算档位是不是过时了，上网查最新建议。中途追加：⑤ 顺便查 OpenAI 有没有 bug；⑥ 老模型都停服了，是不是不用适配了；⑦「gemini 2.5 也是」。

assistant:
全部改了（未提交）。结论先说：**三家协议的思考参数全部从「token 预算」换成了「档位」，原代码在 Gemini 4、新款 Claude、GPT-5.6 / GPT-6 上都会让请求直接 400。**

官方口径（2027-01-02 查证）：
- **Anthropic**（platform.claude.com 的 extended-thinking/reference、adaptive-thinking、effort、model-deprecations 四页）：「Extended thinking is deprecated」。`thinking:{type:"enabled", budget_tokens}` 只在 Mythos Preview、Opus 4.6 / Sonnet 4.6（标「已弃用」）、Opus 4.5、Haiku 4.5 及更早能用，其余型号对 `"enabled"` 直接 400。新款思考常开，深浅用 `output_config.effort`（low / medium / high / xhigh / max），官方建议**省略 thinking 字段**（发 `disabled` 会 400）。effort 支持：Fable / Mythos 全系、Opus 与 Sonnet 4.6 起、Haiku 5.5 起（Opus 4.5 是唯一「预算 + effort」的型号）。停用表：Opus 4、4.1 与 Sonnet 4、4.5 已停服；Opus 4.5 2027-01-22 停服；Haiku 4.5 暂定退役日 2026-10-15 已过。官方建议：Opus 5.6 / Sonnet 5.6 / Haiku 5.5 编码从 medium 起，Opus 4.7 / 4.8 从 xhigh 起，Fable/Mythos 5.x、Opus 5 从 high 起。
- **Gemini**（docs.cloud.google.com thinking 页 + Firebase AI Logic）：Gemini 3 及以后用 `thinking_level`；`thinking_budget`「is deprecated for Gemini 3 and later models」，在 Gemini Argon and later 上「returns a `400: INVALID_ARGUMENT`」。Gemini 4 一代：Hydrogen / Helium / Neon / Argon / Carbon。2.5 在 Vertex 上 2026-10-20 退役，Gemini API 上 12 月起 2.5-pro 改路由到 3.8-flash、2.5-flash 2026-12-18 关停。
- **OpenAI**（Azure 官方文档 learn.microsoft.com/…/how-to/reasoning，2026-12-16 更新；OpenAI 社区帖同口径）：Chat Completions 上「函数工具 + reasoning_effort」受限。gpt-5.6（sol / terra / luna）：只能不传或传 `none`；gpt-6-sol、gpt-6-luna、gpt-6.1-terra：必须传 `none`（不传也失败）；gpt-6-astra、6.1-sol、6.2-astra、6.2-sol、6.3-astra：Chat Completions 上根本不支持函数工具（只能 Responses API）。报错原文：「Function tools with reasoning_effort are not supported for gpt-5.6-sol in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.」

代码改动：
- `thinking-level-presets.mapper.ts` 重写（约 45 行）：预算分支、`claudeTakesEffort`、三个预算常量全删。Claude 一律 `{ effort: level }`；Gemini 一律 `{ thinkingConfig: { thinkingLevel: level } }`；OpenAI 按上面的规则：GPT-6 的 sol / luna / 6.1-terra 一律发 `none`（off 档也是，否则带工具直接失败），GPT-5.6 不发（模型照常按默认档推理，代价是档位对它无效），其余 `reasoning_effort: level`。入参 `Pick<Model, "vendorModelId" | "settings">` / `Pick<LlmProvider, "protocol">`。
- `model-thinking-params.ts`：Anthropic 只剩 `{ effort }`；OpenAI 加 `"none"`；Gemini 只剩 `thinkingLevel`。
- `anthropic-chat-request-body.ts`：去掉 `thinking` 字段，改为 `output_config`；`thinking-body.codec.ts` 的 anthropic 写入改为 `output_config.effort`（与已有 output_config 浅合并）。
- 删除 `resolve-thinking-wire.ts`（只为预算钳制提供默认 max_tokens）与两份专测预算钳制的测试（`anthropic-max-tokens-budget.test.ts`、`resolve-thinking-wire.test.ts`）。
- `agent-turn`：思考上下文偏好那段去掉空判断（行类型本来就是非空的 `PersistentPreferences`，空判断是旧「可选注入」的遗物），日志一行 `log.error("thinkingContext pref read failed", {error})`，与流式偏好同款。
- 偏好默认值：`chat.thinkingContext` 从 false 改 true（`persistent-preferences.repository.ts`）；读失败回退也改 true。没有任何测试或手机端代码钉着旧默认。开 = 全量保留历史 thinking 块（模块注释自称「标准方案，对齐 opencode / deepseek-harness」），代价是每轮多带历史 thinking 的 token。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 33、throw-audit 通过；分层 24/1、服务层边界 9/0、constructor-form 4/4、repo-as-parameter 10/1（基线）；`thinking-level-presets` 7/7（重写）、`anthropic-thinking-body` 5/5（重写，含适配器端到端）、`gemini-thinking-body` 4/4、`openai-thinking-body` 7/7；手机端 437 不变。

留给用户知悉 / 决定：
1. **GPT-6 astra、6.1-sol、6.2 起在本应用里用不了**：它们在 Chat Completions 上不支持函数工具，要支持得新增 Responses API 适配，不在这次范围。gpt-6-sol / luna / 6.1-terra 能用工具但不推理（档位设置对它们等于无效）。
2. **新款 Claude 和 Gemini 3+ 的「off」关不掉思考**：off 只是不带配置、用模型默认档。此时 `ThinkingContextFilter` 会把历史 thinking 块全剥掉（规则 1，其注释依据的是「body.thinking 缺失时保留 thinking 块会 400」的旧规则）。在带工具的多轮循环里这样是否安全人家没有查到明确依据，值得单独核一次。
3. OpenAI 的型号名按 Azure 文档的写法匹配（`gpt-5.6`、`gpt-6-sol|luna`、`gpt-6.1-terra`）；OpenAI 自家接口若用别名可能匹配不上，按原档位发、由服务商报错。
4. OpenAI 协议还被大量第三方兼容端点共用（DeepSeek、GLM 等），给非推理模型发 `reasoning_effort` 的既有行为没动。

用户：① 窗口为空「不触发」那一行直接改；② `handleAbort` 这个闭包是干嘛的，一个变量赋值为什么要搞成闭包。

assistant:
两件都改了（未提交，3 个文件）。

- **`handleAbort` 铺平**：它是早先「统一取消收尾」抽出来的壳——注释说它曾负责保留已写入的半截回复，那些职责后来都挪走了，只剩一句 `stopReason = "cancelled"`，`_branch` 参数没人读。11 处 `await handleAbort("标签")` 全部改成直接 `stopReason = "cancelled";`，定义块、`keep-closure` 豁免和三处提到它的注释一并处理。`agent-turn.manager.ts` 降到 954 行。
- **窗口为空不触发**：`CompactionConditionEvaluator` 的 token 占比判断前加 `if (contextWindow == null) return Result.ok(false);`。改动前（以及原来的触发器）在这个情况下阈值算成 0、等于必定触发——旧测试 T-CT2 的期望相反，这次按旧测试的期望定了。评估器测试补一条，10/10。

验证：类型检查零、构建成功、nm-style PASS、branch 32、tmp-rule 33、throw-audit 通过；constructor-form 4/4、分层 24/1；run-compaction 7/7、agent-runner-stream-bus 6/6。

教训（又一条）：Git Bash 下 `node -e '…'` 的参数里带中文 / 长破折号时可能被改码，含中文的匹配串放进 `.cjs` 脚本文件再跑（Write 工具写文件是 UTF-8，稳）。本轮因此空跑了两次。

用户：`finishRunFailure` 这个闭包又是干嘛的？怎么写得这么麻烦？

assistant:
它是主循环中途的统一出口：12 处失败点都 `return finishRunFailure(错误)`，入口先做取消优先路由（`signal.aborted || AbortError` → 按 cancelled 落出发 FINISHED，否则发 FAILED 交回 Failed）。这条判定必须留在单一入口——失败和按停常同时发生，各调用点自判会漏。

麻烦之处在皮不在骨：名字撒谎（一半职责是取消）、流式行冲刷两分支各写一遍、取消分支抄了一遍循环正常落出的四行、注释大半是提取历史。整理：改名 `quitLoop`，冲刷提到分支前，注释压成三行说「现在为什么这样」。30 行 → 20 行，行为一字不动，`agent-turn.manager.ts` 944 行。

tmp-rule 门禁的 manager-publish 基线键 `finishRunFailure` → `quitLoop` 对换（`scripts/tmp-rule-baseline.json`）。

仍留着的一处不对称：取消分支返回 `Completed({ stop: "cancelled" })`，与循环正常落出相同，与前奏外层的 `new Cancelled(...)` 不同——调用点在嵌套 catch 里 `break` 不出去，所以暂时保留，没动。

脚本教训第二次：中文锚点 `includes("已知失败的统一收尾")` 在文件里明明有却匹配不上（疑似 Write 工具写入的 .cjs 与源文件在某处编码细节不同）。定位改用结构锚点（定义上方连续 `//` 行数 = 8）。

用户：① `bus.publish(EVENT_AGENT_RUN_FAILED, {…})` 没换行；② `stopStreamingRowOnStop` 是干嘛的、哪定义的；③ 闭包是不是把终止和错误混在一起；④ `e.name === "AbortError"` 是老写法吗，为什么和 `signal.aborted` 并行。

assistant:
① 是我收块时挤成一行超了行宽，改回多行。
② 它不是独立函数，是 `runTurn` 的局部 `let`（可空闭包）：每个模型步开流时赋成 `() => streamRow.settle(true)`，`streamRow` 是 `AgentStreamRowCoalescer`（首个内容增量到达时插 assistant 行，后续增量合并写同一行）。`settle(true)` = 停刷新定时器、等插行与在途写落地、把最新内容也写进去。中途停/失败时调它，已吐出的半截内容才不丢；没在流式中时为 null。
③ 是，而且三处（quitLoop 入口、内层 catch、外层 catch）各写一遍「取消判定 + 冲刷 + 标记 cancelled」。内层 `break` 与外层落空后都会走到循环后的 FINISHED 发布 + `Completed`，与 quitLoop 取消分支逐项等价——两处 catch 缩成 `return quitLoop(e)`，取消优先路由只剩一处。文件 944 → 935 行。
④ 手搓是重复：项目有 `RequestAbort.isAbortLikeError`（不碰全局 DOMException，RN/Hermes 上没有）。换成它。并行的原因：`signal.aborted` 是我们自己的真源；`AbortError` 是平台线格式，fetch / SDK / 原生 SSE 被动 abort 时以异常形态冒上来。现有管线里原生 SSE 只在运行信号 abort 时抛 `NativeSseAbortError`，超时是 `NativeSseTransportError("timeout")`——所以 `AbortError` 实际是 `signal.aborted` 的影子，留着是兜底。`RequestAbort.isAborted(e, signal)` 是二者合一的判断件，但多一条「PROVIDER_HTTP_ERROR 消息含 abort」的启发式，会放宽判定，没用它。

验证：类型零、构建成功、nm-style PASS、branch 32、tmp-rule 33、throw-audit 过；run-compaction 7/7、stream-bus 6/6、constructor-form 4/4、分层 24/1。

用户：`bus.publish(EVENT_AGENT_RUN_FAILED, {…})` 为啥不压成一行、怎么又展开了。

assistant:
我理解反了：上一轮的「没换行」其实是在嫌展开。仓库没有格式化配置、没有硬行宽（该文件最长行 318），140 字符的单行完全合规。三处终态发布（quitLoop 两处 + 循环正常落出一处）全部压成单行，`agent-turn.manager.ts` 925 行。规矩：对象参数短就单行，别机械展开。

用户：`new AgentStreamRowCoalescer(this.messageManager, …)` 把 manager 当入参、干嘛不直接用 manager？这个类有什么必要？

assistant:
判断：类有必要（首个增量插行、之后 500ms 节流写同一行、单写在途，是真实的时序状态机，塞回 agent-turn 只会更糟），但接法脏：假接口 `AgentStreamRowMessages`、四个构造参数、`onRowBegun` 回调、收尾一半在调用方。用户说「改」。

改法（已落地，未提交）：
- 新管理器 `internal/domain/manager/agent/agent-stream-row.manager.ts`（`AgentStreamRowManager`，零参托管，`CoreContainer.get("messageManager")` 直取），登记进 `core-rows.ts` / `core-set.port.ts`（行名 `agentStreamRowManager`）。
- 每步可变状态收成纯数据 `AgentStreamRowState`（`internal/domain/model/agent/agent-stream-row-state.ts`，仿 `TaskRunContext` 落 model），方法 `open / push / settle / complete` 之间传递。
- `complete(state, changes)`：收住节流写后把流式行改成最终内容，返回落库那条消息；没建过行或行已不在返回 null，调用方整条 append。原来 agent-turn 里「settle(false) → 自己 updateByParams → 自己用 streamRow.message 拼消息」搬了进去；空回复占位那条也走它。
- `settle` 幂等（`closing` 后不再动作），所以 agent-turn 里外层只需 `let streamingRow: AgentStreamRowState | null`，`quitLoop` 与「请求被中断没抛异常」两处 `settle(streamingRow, true)`；闭包钩子 `stopStreamingRowOnStop`（声明 + 赋值 + 5 处「调用 + 置空」）与 `onRowBegun` 回调全删。回调原惟一有效作用（有行即算已落 assistant）改由空回复分支里 `if (streamRow.rowId != null) assistantAppendedInRun = true` 承担。
- 门禁两处顺手合规定型：`beginRow` 单调用点内联进 `push`（async IIFE）；`settle` / `complete` 的提前 return 改肯定条件（branch 门禁 32 不涨）。
- 旧组件文件 `git rm`；`repo-as-parameter.test.ts` 规则二账本里它的欠账条目删除；`dup-signatures-baseline.json` 六个旧键五个对换到新文件、一个（`onRowBegun()` 调用）无对应删除。

验证：core 类型零、构建成功、`nm-style check --changed` PASS、branch 32、tmp-rule 33、throw-audit 过；架构测试三个红均为基线旧红（prompt-input.builder 规则二、presentation 快照、测试树断 import），与本次文件无关；stream-bus 6/6、run-compaction 7/7、评估器 10/10、api-key 9/9、构造形态 4/4、服务层边界 9/0。agent-turn 918 → 909 行。

用户：`AgentStreamRowState` 字段这么多都用的上？给谁用的？持久化吗？

assistant:
不持久化，一步生成期间的内存状态；只有管理器自己的方法读写，agent-turn 只读过一次 rowId。字段逐个核过都有用。但我把原类拆成「状态对象 + 方法收 state」是走反了：调用方抱着整个状态对象转手。改成管理器 `open()` 直接返回带闭包的 `AgentStreamRow`（`rowId / push / settle / complete`），十五个字段变成闭包局部；`model/agent/agent-stream-row-state.ts` 删除。我引用 nm-code-style §9.4 信号①当依据，被用户质问出处——我确实没说出处、且套得比原文宽（原文说的是模块级自由函数 createXxxState + fn(state)，我的是类方法）。

用户拍板：**nm 的那一条过期了，不要按它来；把 skill 里那一段删掉。** 已删 `.agents/skills/nm-code-style/SKILL.md` §9.4 信号①（createXxxState + fn(state)）与交付前检查里对它的提及。闭包版的取舍理由此后只算「谁用谁拿着」的常识判断，不再引规范。

收尾：`scheduleFlush` 被风格检查报单引用要内联，实际它会调自己（在途写结束后有新增量要再排一次），工具的 keep-local 只认 >20 行的函数，这个 17 行，标了无效，已撤掉标记；这条当工具误判（没算自调用）留着，不为它拧代码。

用户：改成管理器版的，都让你删 skill 了还保留闭包干嘛。

assistant:
对，闭包版的惟一依据就是删掉的那条。退回管理器版：状态是纯数据 `AgentStreamRowState`（`model/agent/agent-stream-row-state.ts`，15 个字段，逐个核过都有用、不持久化、只有管理器的方法读写），`push / settle / complete / open` 都是 `AgentStreamRowManager` 的方法、收 state 传。agent-turn 调用点改回经 `this.agentStreamRowManager`。闭包版不保留。

验证：类型零、构建成功、nm-style --changed PASS（方法版没有 scheduleFlush 那条误报）、branch 32、tmp-rule 33、throw-audit 过；stream-bus 6/6、run-compaction 7/7；两个架构红是基线旧红。管理器 149 行，状态 28 行，agent-turn 909 行。

用户连环质问流式行：写库与刷屏不同步丢不丢消息；「不能高速写库」谁说的、测过吗；flush 原生是否自带；累积重复要干净不要成本；协议层拼接是否本身就是节流；为什么不和 UI 统一 32ms。

assistant:
认下三处说过头：① 「互不等待所以不丢」——界面路径不丢，但数据库在两次刷写之间有窗口，硬杀会丢；② 「高速写库刷爆」没测过就沿用注释；③ 把 2939ms 摆成了关键路径，其实是摊在整次回复里的后台刷盘时间（单写在途 + 在途期间攒着，不堵流）。

实测（桌面 better-sqlite3，文件库 WAL，6000 字回复每片段整段重写 2000 次）：synchronous=NORMAL 175ms，FULL 2939ms（1.47ms/次，几乎全是提交刷盘）。项目启动只设 journal_mode=WAL，未设 synchronous → 默认 FULL。append-only 省的是重写正文（占比小），省不掉提交次数。驱动层只有事务性 `TdbcConnection.batch`，没有定时合并提交；用户说的「原生 flush」待其指认。

协议层 `*-reply.coalescer.ts`：一个 SSE 事件一个增量事件，不合并不定时；toResult 的 join 是流结束后的格式转换，不是节流。节流只有两处：手机端 32ms 合并（对渲染）、落库定时器（对库），下游不同不重复；重复的是 text/thinking 攒两份（协议跟踪器 + 流式行），清理方案（协议无关累积器一份，两边都读它）待用户点头。

用户拍板：落库间隔与 UI 统一。`FLUSH_INTERVAL_MS` 500 → 32（桌面估算：31 次/秒、每秒约 46ms 后台刷盘，硬杀丢失窗口半秒 → 32ms）。tsc 零、构建成功、stream-bus 6/6。

用户拍板：UI 与后台节流同频就复用——核心包做惟一流式出口、按拍把节流后的事件发上总线，app 直接用；手机端 64ms 刷新缓冲也删；「文本攒两份」与「节流重复」一起处理。

assistant（已落地，未提交）：
- 核心包 `AgentStreamRowManager` 成为一步流式回复的惟一出口：`push` 攒增量；每 32ms 一拍 `flushPending`（文本 / 思考各至多一条总线事件，带 sessionId/runId）+ 写库；换种类先把它前面那种发出去（两种内容不交错）；工具调用等其余事件发出前运行循环先 `flushPending`，顺序不乱；`settle` / `complete` 先把剩余增量发完。`wrapStreamForBus` 只剩工具调用与用量两类事件。
- 文本只攒一份：协议层跟踪器是惟一累积者。OpenAI / Gemini 跟踪器的 `textParts / thinkingParts` 数组改成 `text / thinking` 字符串；Anthropic 跟踪器块结构不动、另记两串全文。`TextDeltaStreamEvent / ThinkingDeltaStreamEvent` 多一个 `snapshot` 字段（到目前为止的全文）。流式行不再自己拼全文，`state.text / thinking` 只是快照引用；`pendingText / pendingThinking` 是待发的一拍增量。
- 手机端 `session-stream-unit.ts`：32ms ingress 队列与 64ms apply 缓冲删除，事件到达即 `applyStreamSegments`；`lib/logic/chat/stream-apply-buffer.ts`、`lib/model/chat/stream-apply-buffer.ts` 与其测试删除。网页视图侧的 rAF 合流是渲染层的事，保留。
- 测试：`agent-runner-stream-bus` 改成只测工具调用与用量（5/5，原 T-SC8 顺序测试迁到流式行）；新增 `agent-stream-row.test.ts` 4 条（一拍一条、换种类先发、工具调用前冲净 + 收尾只发一次、写库取快照）。
- 基线键：tmp-rule `agent-turn#scheduleStreamPublish` 保留（工具调用 / 用量发布仍在），新增 `agent-stream-row#flushPending`。

验证：core 类型零、构建成功、nm-style --changed PASS、branch 32、tmp-rule 33、throw-audit 过；协议层 32 个测试文件全绿；手机端类型零错误、eslint 0 error；流式单元 pipeline / messages 测试全绿。基线旧红核对过（stash 对比）：annotate-drafts-send 3/9、doom-loop 5/7、llm-result-extra 17/2、model-request-tools-stream 0/1、手机端 6 个（accum-perf 缺方法、静态守卫目录清单 / 越界）均与 HEAD 一致。

未做：真机上经原生桥的刷盘 / 发事件开销没测。

用户：`AgentStreamRowState` 改成 class、支持构造函数；不要假构造函数——入参不能是简单对象。

assistant:
改成只有构造的类（nm-tmp-rule §3.3 的形态）：四个位置参数 `constructor(sessionId, projectId, runId, protocol)`，其余字段用初始值声明。`AgentStreamRowManager.open(session 对象, protocol)` 成了收对象袋的单行转手壳，删除；运行循环直接 `new AgentStreamRowState(sessionId, projectId, runId, protocol)`。流式行测试随改。tsc 零、构建成功、nm-style PASS、branch 32、tmp-rule 33；agent-stream-row 4/4。
user:
贴出 AgentStreamRowState 全部字段，再问一遍「这个状态到底给谁用、状态机拿这些字段干嘛」；`push(state, kind: "text" | "thinking", delta, snapshot)` 这个模型设计不好——流式的本质是 `ContentBlock`（TextBlock / ThinkingBlock / RedactedThinkingBlock / ToolUseBlock）的流式，agent 只是外壳；与其说是 state，不如说是对不同模型 SSE 的统一内部封装（nm-sse 那种）。流式应该对着 ContentBlock 设计，问人家怎么看。看完方案回「做」。

assistant:
同意，并指出现状把「一串正在生长的 ContentBlock」压扁成了两根字符串：`kind` 联合类型是手抄的块类型，块边界、先后、数量全丢；库里的预览永远是「思考一块 + 正文一块」，和这一步结束后写进去的最终内容不同构；协议层攒带结构的块、流式行攒压扁的串，结构上的两份还在。

落地（未提交）：
- 事件模型（`api/model/llm/index.ts`）：`TextDeltaStreamEvent(index, text, snapshot)` / `ThinkingDeltaStreamEvent(index, text, snapshot)` 各加块索引，`snapshot` 改为**块内**快照；新增 `BlockEndStreamEvent(index, block)`（CHAT:BLOCK_END，定型块：带签名的思考块、加密思考块、工具调用块），删掉 `ToolUseStreamEvent` 与 `ChatToolUseData` 事件变体；`LlmBlockStreamEvent` = 这三种。没有单独的 BlockStart——某索引的第一个增量即开始。
- 块索引 = 它在最终 blocks 里的位置。Anthropic 按真实块序（活动块刷新时 `state.blocks.length - 1`，增量用 `state.blocks.length`）；OpenAI / Gemini 是扁协议：思考固定 0、正文固定 1、第 n 个工具调用 2+n，缺的位置空着。
- 三家适配器：增量事件带索引与块内快照；块定型时把**同一个块实例**交给流（Anthropic `flushActiveBlock` 改成先算 block 再 append 再发；OpenAI / Gemini 仓储正常收尾给思考 / 正文块补发定型事件，工具调用在就绪时发）。`StreamPartialBlocksBuilder.build` 按同一套索引发定型事件；Anthropic 中止路径调用它时不再传 onStream（工具调用在块刷新时已交过，重建的扁块索引与真实块位不一致）。`AnthropicReplyCoalescer.toResult` 去掉 onStream 参数。
- 流式行（`AgentStreamRowState`）：`text / thinking / pendingText / pendingThinking` 换成 `blocks: Map<number, ContentBlock>` + `pending: Map<number, string>` + `lastIndex`；`push(state, event: LlmBlockStreamEvent)`，换块先把前一块的增量发出去；写库内容 = 按索引排好的非空块（空判据与协议层一致：只有签名的思考块算有内容）。
- 协议标记统一：新增 `component/llm/block-protocol.mapper.ts`（`BlockProtocolMapper.tag(blocks, protocol)`），agent-turn 的最终块和流式行预览的块都经它打标记，两边形状一致。
- agent-turn：块事件进流式行；BLOCK_END 先 flushPending 再交给总线包装；`wrapStreamForBus` 从定型事件里取 tool_use 块发 `EVENT_AGENT_STREAM_TOOL_USE`（只带 id / name / input，签名不上总线）。对手机端的总线事件契约不变，手机端零改动。

验证：core tsc 零错误、构建成功、nm-style --changed PASS、branch 32、tmp-rule 33、throw-audit 过、namespace 过；手机端 tsc 0 错误。流式行测试 6/6（新增：定型块替换快照、真实块序进库、扁协议空位不留块）、stream-bus 5/5、run-compaction 7/7。协议层 207/2、provider 82/9、run-agent-turn 系列 10/39——都用「暂存改动、干净提交上重跑」比过，逐条一致，均为基线自带（llm-result-extra 的 agent 未登记、设置文件 thinkingLevel 用例、早死的 run-agent-turn 用例）。架构守卫 102/3，三个红与此前基线相同。

门禁踩坑两处、已合规：流式行 content() 里的链式三元改成 if；OpenAI 收尾里 if/else 压成的长三元被 branch 门禁拦下，改回 let + if/else。

用户本轮之前的两条拍板（同会话、已在工作区）：① `nm-code-style` 9.4 信号①（createXxxState + fn(state, …) = 闭包手写穿参）过期，已从 skill 删除，以后不按它来；② 流式行保持**管理器版**（状态是纯数据类、push / settle / complete 是管理器方法），不保留闭包版。

没做：手机端投影仍按正文 / 思考两个分区累积（按块投影是第二步）；真机经原生桥的刷盘 / 发事件开销没测。
user:
两问：① `pending = new Map<number, string>()`——为什么不攒专用的事件而用 string？② `AgentStreamRowState` 里 `sessionId / projectId / runId / protocol`（以及 `row`）不是状态，是 session 运行环境参数，应该拆出来，manager 用的时候同时传两个参数，怎么看？看完方案回「做」。

assistant:
两件都做了（未提交）：
- 新增 `model/agent/agent-stream-context.ts`：`AgentStreamContext { sessionId, projectId, runId, protocol }`。`AgentStreamRowManager` 四个公开方法和三个私有方法一律 `(context, state, …)`。运行循环里 `protocol` 是每步才有的局部量，而外层 `quitLoop` 要收尾，所以外层用 `streaming = { context, state }` 一起记；循环内直接用局部 `streamContext`。
- `AgentStreamRowState` 只留运行中会变的十个字段：`blocks`、`pending`、`row`、`beginPromise`、`beginFailed`、`flushTimer`、`flushInFlight`、`dirty`、`closing`、`lastFlushAtMs`。`rowId` 删（和 `row` 同一时刻赋值，就是 `row.id`）；`lastIndex` 删（看 `pending` 末尾事件的索引即可）；构造函数没有入参了，直接 `new AgentStreamRowState()`。
- `pending` 改成 `Array<TextDeltaStreamEvent | ThinkingDeltaStreamEvent>`：协议层来什么攒什么，`flushPending` 用 `splice(0)` 取走、按首个事件的类型选总线事件、文本 join；不再从 `blocks` 查表反推类型。不变量：换块时先冲，所以同一时刻 pending 里只有同一个块的事件。

验证：core tsc 零错误、构建成功、nm-style --changed PASS、branch 32、tmp-rule 33、throw-audit 过；手机端 tsc 0 错误。流式行 6/6 + stream-bus 5/5 + run-compaction 7/7 = 18/18；协议层 207/2（基线同两条）。
user:
连续追问 state 里的 `row: NovelMasterChatMessage | null` 与 `closing`：这两个不是累加状态；结束该由 manager 判断、方法直接返回消息，不该回填状态。逐条驳人家的用法清单：push / writeLatest / settle 要的只是行 id；complete 是「生成」消息不是「使用」消息；`updateByParams` 的返回不用改，更新成功后自己拼就行。回「高」（= 搞）。

assistant:
改了（未提交）：`AgentStreamRowState` 不再存消息对象，换成插行得到的四个事实 `rowId: string | null`、`rowSeq`、`rowModelName`、`rowCreatedAtMs`。push / writeLatest / settle 只看 `rowId`；`complete` 更新成功后当场拼消息返回（id = rowId，sessionId 取 context，seq / 模型名 / 创建时间取三个事实，usage 取 changes），`updateByParams` 不动、不按 id 回读。`closing` 保留——它是「这一步收过尾」的事实，settle 可能被调两次。运行循环里两处 `streamRow.row` 改读 `rowId`。

查证到的事实：complete 交回的消息，运行循环只读 `id`，再整条交给 `usageRecords.record(message, source)`；账本读 role / usage，并连同 id / sessionId / seq / modelName / createdAtMs 写用量记录（注释明确「不按 id 回读」）。所以更新那一刻缺的只有 seq / 模型名 / 创建时间三个值，是插行时才定下来的。

门禁踩坑：complete 里改成「rowId == null 就提前 return」被 branch 门禁记为 guard 站点（33），改回肯定条件嵌套，回到 32。

验证：core tsc 零错误、构建成功、nm-style --changed PASS、branch 32、tmp-rule 33；流式行 6/6 + stream-bus 5/5 + run-compaction 7/7。

没采纳的更大方案（已向用户说明，用户没选）：每步一个实例（`open(context)` 返回带私有状态的 AgentStreamRow）。
user:
贴出 `quitLoop` 闭包：抽成 private 方法；手机端不是还没改吗，派个子代理去改（随后明确要异步 agent）。

assistant:
核心包（已落地、未提交）：
- `quitLoop` 闭包抽成 `AgentTurnManager.quitRun(scope, signal, e)`。它捕获的 `streaming / vfsMutatedInRun / last` 在循环里会变，收成一个就地更新的 `AgentRunQuitScope { sessionId, projectId, runId, streaming, vfsMutated, last }`（文件内 interface，不导出），循环里直接改它的字段；`signal` 作参数。闭包里那句 `stopReason = "cancelled"` 只服务于它自己紧接的发布（赋完即 return），所以方法里直接写 "cancelled"，不往外带。12 处 `return quitLoop(e)` → `return this.quitRun(quitScope, signal, e)`。
- 基线键对换：tmp-rule `agent-turn.manager.ts#quitLoop` → `#quitRun`（manager-publish 站点随方法搬迁），仍是 33。
- 总线流事件补 `blockIndex: number`：`AgentStreamTextDeltaPayload / AgentStreamThinkingDeltaPayload / AgentStreamToolUsePayload`。流式行 `flushPending` 取 `events[0].index`；`wrapStreamForBus` 从定型事件取 `ev.index`。手机端只读载荷，核心包改完手机端 tsc 仍 0 错误。
- 验证：core tsc 零错误、构建成功、nm-style --changed PASS、branch 32、tmp-rule 33、throw-audit 过；流式行 + stream-bus + run-compaction 18/18。

手机端按块投影：已派后台子代理（只改 apps/mobile，把 `session-stream-unit.ts` 的正文 / 思考两个分区改成按 blockIndex 归位的有序块列表，连带下游投影与测试），等它回来抽查。

用户同轮还提的设计意见（未执行，等人拍板）：state 里 rowId 四事实 + 簿记字段「不是累加、应单独成对象、和 sessionId 一类」。人家答复：分界线是「模型说了什么」vs「管理器为它做了什么」，其中 flushTimer / flushInFlight / dirty / lastFlushAtMs 每拍都变，不是一次性；要让它们只归管理器可见，纯数据 state 做不到，要么每步实例（推荐），要么管理器内 WeakMap 侧表。

user:
`quitRun` 别搞通用方法在里面 if 区分，提前 return、直接内联，就像前奏 `if (!providerFound.ok) { bus.publish(FAILED…); return new Failed(…); }` 那样；随后追加：「`stopReason = "cancelled"; break;` 这个提前返回你也没改啊」，以及「直接用 edit 不更快吗？有必要脚本吗」。

assistant:
- 全部内联（`agent-turn.manager.ts`，未提交）：`quitRun` 方法、`AgentRunQuitScope` 类型删除，回到普通局部量 `last / vfsMutatedInRun / streaming`。10 处 Result 失败点就地写「判停 → 否则发 FAILED + return new Failed(x.error)」；内层 catch、外层 catch 就地冲刷流式行 + 判停 + 发事件 + 交回。
- 取消出口也全部改成就地提前返回：19 处「`stopReason = "cancelled"; break;`」改成发 FINISHED(stop:"cancelled") + `return new Completed({ stop: "cancelled", last })`。`stopReason` 只剩第 699 行那个不退出的置位（按停后仍把行收完再正常落出）和 completed / max_steps 两处自然结束的 break。
- 基线键：`tmp-rule-baseline.json` 删掉死键 `agent-turn.manager.ts#quitRun`。
- 教训（用户点名）：同形状多处改动用编辑工具的全量替换（按缩进分批），别写 node 脚本——这轮脚本连错三次（捕获对象却写 `.message`、首行丢缩进、锚点缩进数错），都被写入前的校验拦住；用户也嫌绕。
- 门禁读数更正：`check:branch` / `check:tmp-rule` 的输出是「新增 N 处」= 未登记基线的发现数，**退出码一直是 1**，HEAD 上本来就是 branch 32 / tmp-rule 33。之前每轮把它读成「和基线一致、通过」是错的。正确口径：与干净 HEAD 比，新增为 0 才算没带出问题。本轮用 `git worktree add --detach <tmp> HEAD` 跑对照：核心包文件零新增；工作区多出的 2 处 branch 在 `apps/mobile/.../session-stream-unit.ts`，属于后台子代理正在进行的改动。nm-style 的 4 条 INLINE_CANDIDATE 同样全在手机端。
- 验证：core tsc 零错误、构建成功，流式行 + stream-bus + run-compaction 18/18。
- 手机端按块投影的子代理仍在后台跑。

user:
内联后的失败点里「失败后再判停」有必要吗？错误就是错误，不能改成终止吧。→「删」。

assistant:
- 用户拍板：Result 失败点不认停止信号，失败就是失败，不做「失败恰逢按停算取消」。9 处（visibleRead / built.value / evaluated / hiddenDepth / completed / appended / usageRecorded / doomLoopResult / appendedResults）删掉失败分支里的 `if (signal.aborted)` 守卫，只剩「发 FAILED + return new Failed」两行。
- 判停保留在认停止信号的路径：`requested.kind === "failed"`、内层 catch、外层 catch（请求被掐断以异常形态冒出来，不判停会把正常按停报成出错）。
- 验证：core tsc 零错误、构建成功、流式相关 18/18；核心包文件在 branch / tmp-rule 门禁上相对 HEAD 无新增未登记项。

user:
`promptInput.build(session, step, { definition, ...(session.parentSessionId == null ? { taskContext: { savedModelId } } : {}) })`：工具让循环直接查、当参数给 builder；模型对象整个传而不是只传 id；`parentSessionId == null` 判断没必要，build 里有 session 自己能判。

assistant:
- 第三条成立并已改：`getToolNames` 在 `isChild` 时 `allowed.delete("task")`，子会话名单里没有 task，`taskContext` 带上去也用不到，调用方的判断纯多余。现在是 `{ definition, taskContext: { savedModelId } }`。core tsc 零错误、构建成功、run-compaction 7/7 + 流式行 6/6。
- 第二条不建议：`taskContext` 的惟一读者是 task 工具，`def.model ?? subagent.savedModelId` 只拿 id 给子会话落模型；子运行开始时自己按 id 查行并校验启用。传对象只是把数据放大，没有新用途。
- 第一条不建议（等人拍板）：工具解析和「回合快照」绑在一起——`build` 第 0 步解析工具 / 技能 / 时间 / 文件树并存进 `this.turns`，后续步复用（纯追加，命中前缀缓存）；另有三个读口（prompt-preview、prompt-usage、session-usage）也走 `build` 且没有循环替它们查工具。把解析搬去循环要么读口再留一份、要么快照机制跟着搬，是搬家不是简化。

user:
① 「你不服给理由」→ ② 指出 `build` 是提示词，和子会话没关系；工具该有自己的管理器，按 agent + session 查出可用工具；「你是不是把提示词和工具调用搞一起去了」；③ `req.onStream?.(new EndStreamEvent(result))`：界面与落库都是循环干的，chat 事件给谁用、回调还干什么。

assistant:
- 认了：`PromptInputManager.build` 一个方法干了两件事（解析工具 + 拼提示词），task 的运行期数据 `taskContext` 因此从 `build` 门口进来。目标形状（已给用户、等点头）：新建 `TurnToolManager.resolve(session, { definition? })` → `{ tools, skillsReferencedNames }`，把 `AgentManager.getToolNames / getTurnTools` 搬进去；`taskContext` 删除（task 工具自己 `modelManager.queryBySession(ctx.session)`）；`build(session, step, { definition?, tools? })` 只拼提示词，快照只剩时间 / 文件树；循环第 0 步解析一次、每步传入；三个读口先 resolve 再 build。
- `onStream` 的事实：它的消费者只有运行循环（增量 → 流式行；定型块 / 用量 → 总线；`CHAT:END` → `stepResult`）。正常结束时仓库既发 `CHAT:END` 又交回同一个结果，事件那份是冗余的；它惟一不可替代的用途是**被取消时**：Outcome 是 Cancelled、没有值，半截结果只能靠事件带出来（`stepResult ?? value`）。
- 手机端子代理（按块投影）完成并抽查：mobile tsc 0 错误、eslint 0 error；纯函数 / 投影测试 23 过，1 败是基线的 `settleAsInterrupted`；另两套件在加载期就败于 `test-utils/core-shim.ts` 引用已删的 core dist（基线自带）。抽查发现 branch 门禁比 HEAD 多 4 处（都在子代理改的文件）：`stream-apply-buffer.ts` 长三元改 if；`ingestDelta`、`materializePartialBlocks` 两处守卫翻成长内容进 if；`ingestToolUse` 十条件守卫打 keep-branch。修完 branch 32 / tmp-rule 33，与 HEAD 相同。
- 子代理留下的三个待拍板：① 基线测试里被删 API（markHydrated / settleAsInterrupted 等）要不要单独一轮迁；② 网页视图仍聚合为三分区，是否要按块序渲染；③ 块字段命名（thinking 沿用 text、tool_use 平铺字段）。

user:
① 「不能返回 AsyncIterator<InFlightRequest> 吗？」② 「Hermes 有引擎或者模拟器吗？在 windows 上试试」③ 「先提交一轮，然后派异步子代理去干（工具管理器拆分），你进行实验和探索」。

assistant:
- 已提交四轮（未推送）：`e6a56a9f5 refactor(agent)` 流式行管理器化 / 按块建模 / 循环出口内联；`10a5f4527 refactor(mobile)` 流式投影按块归位；`70f77711b docs(skill)`；`7fd5e5ead docs(memory)`。
- 工具管理器拆分（TurnToolManager、删 TaskRunContext、build 只拼提示词、三读口先解析再拼）已派后台子代理，只改 packages/core 与基线文件，不提交。
- 流式形状的结论（回应用户「AsyncIterator<InFlightRequest>」）：可行且不用给在途请求规矩开例外——返回值既是 InFlightRequest（result + abort），本身又可异步迭代；增量从迭代出、结局从 result 出。
- Hermes 实验（项目用 Hermes v1 250829098.0.10，RN 0.85.3）：
  - Windows 上没有 v1 的独立命令行运行时（GitHub 发布停在 v0.13.0；Maven 只有 hermes-android / hermes-ios；node_modules 里的 hermesc 1.0.0 是别包带的老编译器）。v0.13.0 独立解释器（需 `-Xmicrotask-queue` 才开 async）不支持 async 箭头 / async function* / for await——与手机引擎不一致，不能作数。
  - 真机实测（华为 EBG-AN00，已装调试版 com.novelmaster，走 Metro，临时探针放在 apps/mobile/index.js 顶部，测完 `git checkout --` 还原）：`[HERMES-PROBE-B] async-arrow:ok | asyncIterator-symbol:true | stream:ab->{"done":true,"value":{"kind":"cancelled"}}`；`[HERMES-PROBE-A] yield ×2 | generator-return:{"end":2} | forawait:0 | forawait:1`。即 v1 支持异步箭头、Symbol.asyncIterator、原生异步生成器与 for await；手写 next() 的流对象在 abort 后立刻落定。
- 顺带发现（基线自带，未修）：`apps/mobile/metro.config.js` 的断言钉 `StoredNovelMasterChatMessage`，这个名字在 core 源码和 dist 里都已不存在，`npx react-native start` 在 HEAD 上直接起不来；实验用临时配置绕过，未提交。另：该机有 AVD `novel-master-machine`，真机序列号 DSLDU20407006179。

user:
贴出 `turn-tool.manager.ts` 里的 `private get websiteService()`：「这怎么依赖 Service 了？manager 只能依赖 manager 或者 repo」。

assistant:
- 越层是一类不是一处：核心包 6 个管理器文件 7 处取服务层行——website-tool（websiteService.queryById）、turn-tool（websiteService.queryByParams，系随 AgentManager.getToolNames 搬迁，HEAD agent.manager.ts:41 已有）、skill-tool（skillsService.queryByLocation）、subagent-session（sessionRuntimeService.createSubSession）、subagent-tool（sessionRuntimeService.queryById / messageRuntimeService.queryByParams ×2）、skill.manager（vfsIoService.exportZip）。纠正方向：换到底层管理器 / 仓储的行（messageRuntimeService.queryByParams 即 messageManager.queryByParams），再确认这些服务行在核心包无消费者。排在工具管理器拆分之后，未动。
- 工具管理器拆分（子代理完成，人家独立复核通过，**未提交**）：新建 `manager/tool/core/turn-tool.manager.ts`，行 `turnToolManager`，公开 `resolve(session, definition)` → `{ tools, skillsReferencedNames }`，另有为三个读口补的 `resolveDefinition(session)`；AgentManager 删 getToolNames / getTurnTools；`PromptInputManager.build(session, agentStepIndex, { definition, tools, skillsReferencedNames })` 只拼提示词，快照只剩 getNow / getFiletree；TaskRunContext 删除，BuiltinToolSubagentContext 只剩 parentSessionId；task 工具改 `modelManager.queryBySession(ctx.session)`；循环在 for step 之前解析一次，失败发 FAILED 交回不判停；三读口 resolveDefinition → resolve → build。
- 复核：core tsc 0、build 0、mobile tsc 0；相关测试 153 过 / 3 败（基线架构守卫）；branch 32 / tmp-rule 33 与 HEAD 相同。子代理自报的基线红（读口三件套、skills-tool-context-assembly、run-agent-turn、subagent-* 旧接口）未扩大修复。
- 待用户定：`resolveDefinition` 放在工具管理器里是否合适；本轮是否提交。

user:
「resolve / resolveDefinition 这名字风格不对，query 就是 query」。

assistant:
- 改名：`TurnToolManager.resolve` → `queryTurnTools(session, definition)`，`resolveDefinition` → `queryDefinitionBySession(session)`；读口与循环里的局部量跟着改（`resolved` → `turnTools`、`turnToolsResolved` → `turnToolsQueried`），注释与测试标题同步。core tsc 0、build 0、mobile tsc 0，相关测试 39/39，branch 32 / tmp-rule 33。
- 规矩记下：查询类方法一律 `query…` 命名（对齐 queryBySession / queryMergedById），不用 resolve。未提交。

user:
「先修越界，再干回调」，并对工具体系逐条点评：① `queryTurnTools` 不该把 skillsReferencedNames 和 tools 混出去，技能与工具解耦，循环自己查；② MCP 的 callTool / call 应直接返回 InFlightRequest；③ MCP 里「取消是控制流不是失败」却包成 TOOL_CANCELLED 错误码，控制流恶心；④ 注册表的「重名只注册第一个」告警没必要（server 内、server 间都不允许重名）；⑤ `websiteService` 别忘；⑥ `ToolDescriptionInput` 聚合参数不合理——工具描述要查什么自己查，给 session 就够，website / mcp 与会话 agent 无关；根子在 queryTurnTools 里替工具拼名字；⑦ `ToolRegistry.fillBuiltins` 懒加载私有方法应改 static / bootstrap；⑧ 描述应统一成函数，不要 `typeof description === "string"` 分叉。

assistant:
- 越层纠正完成（未提交）：实际是 **8 处 / 7 个文件**（之前漏了 run-compaction.manager 用 `CoreContainer.get("messageRuntimeService")`，搜索只匹配了小写 container.get）。全部换到底层行：website-tool / turn-tool → websiteManager；skill-tool → skillManager（已有同 getter，去重）；subagent-session → sessionManager.createSubSession，并在管理器里补发 EVENT_SESSION_CREATE（服务层原本发、手机端会话列表刷新靠它）；subagent-tool → sessionManager / messageManager；run-compaction → messageManager（结构满足 RunCompactionMessages）；skill.manager.exportZip → 新增 VfsExportManager.exportZip（exportZipInner 从 vfs-io.service 搬入），开始 / 结束事件由 SkillManager 自己发；vfs-io.service.exportZip 改为 transfer 包着管理器的 exportZip，ZipBuild 导入删除。
- 基线：tmp-rule 加键 `skill.manager.ts#exportZip`（发布点从服务层搬进管理器）；branch 32 / tmp-rule 33 与 HEAD 相同。
- 测试：run-compaction 的替身从服务行改登记 messageManager 行（7/7）；agent/chat/tool/compaction/architecture 合计 554 过 / 48 败，败的都是基线死测试（如 agent-tool-policy 两个文件 import 的 register-builtin-tools.manager.js 在 HEAD 之前就删了）。
- 用户的 8 条点评均成立，尚未动；与「回调改迭代器」是同一条原则（取消是控制流、查询自己查自己要的）。建议作为工具体系一轮，排在进行中的回调改造之前或并行。


user:
继续做吧（工具体系一轮：用户此前 8 条点评——技能与工具解耦、工具描述不该由 queryTurnTools 拼聚合入参而应各工具按 session 自查、注册表内置登记该走 bootstrap/构造、删 MCP 重名告警、MCP callTool 返回 InFlightRequest、取消是控制流不是错误码；顺序：先修越层，再工具体系，再回调改迭代器）。

assistant:
做完工具体系一轮（未提交），按点评逐条落地：

- **描述统一成按会话求值的异步函数**：`ToolDefinition.description: (session) => Promise<string>`，另有可选 `available?: (session) => Promise<boolean>`。`ToolDescriptionInput` 聚合入参整个删除。skill 描述自己 `skillManager.queryValidSkillByProjectId(session.projectId)`；task 描述自己 `agentManager.queryMergedByProjectId`（排除 primary 与 `agent.id === session.agentId`）；website 描述自己查站点，`available` 判「有可运行站点」（站点读失败不摘工具、描述降级空清单，保持旧行为）；mcp 适配器描述 `async () => 前缀 + 条目描述`。
- **queryTurnTools 只回工具**：签名 `queryTurnTools(session, definition): Promise<Result<readonly TurnTool[], AppError>>`，不再查 agent / 技能 / 站点、不再求描述；website 摘除改走通用的 `available` 钩子。
- **技能引用集合归提示词侧**：它是拼提示词时扫历史得出的「可见窗口里已 `$` 引用的技能名」，skill 工具运行时读它决定返回短提示。原来由 queryTurnTools 建集合、循环抱着传给 build、再经 ctx 塞给 skill 工具。现在 `PromptInputManager` 用 `WeakMap<Session, Set<string>>` 按会话记，运行侧（给了步序号）每步回填、读口不碰；公开 `queryReferencedSkillNames(session)` 给 skill 工具按会话取。`build` 选项只剩 `{ definition, tools }`，`BuiltinToolSkillsContext` 删除，`SkillToolContext = ToolRunScope`。
- **描述求值挪到回合快照**：`TurnSnapshot` 多一项 `getTools`（与 getNow / getFiletree 同一个懒取模式，整回合求一次）；`PromptInputSource.getTools(): Promise<readonly LlmToolDefinition[]>`，builder 不再自己 map 描述。
- **注册表改构造期登记**：`ToolRegistry` 删 `fillBuiltins` 懒加载；`constructor(builtins: readonly RegisteredTool[] = [])`，静态 `ToolRegistry.builtins()` 从 CoreContainer 取十个内置工具实体，core-rows 行写 `new ToolRegistry(ToolRegistry.builtins())`；测试 `new ToolRegistry()` 不带内置。删 `get/list/getByNames` 里的懒加载调用与「同名只登记第一个」告警。
- **MCP**：`McpManager.callTool(serverId, toolName, args)` 返回 `InFlightRequest<Result<unknown, McpFailure>>`（内部 AbortController；`abort()` 按下在途协议请求，取消落 `Cancelled("user-stop")`，协议失败仍包在 Completed 的 Result 错误侧；404 重发前判停）。`McpToolAdapter.run` 直接转发它：`abort: () => request.abort()`，完成分支经 `renderResult`（原 `call` 改名，只做结果整理）；取消分支原样向上交还，`TOOL_CANCELLED` 错误码在这条链上不再产生。同名条目后者覆盖前者（与表内其它同名覆盖一致），返回名用 Set 去重。
- 验证：核心包类型 0 错误、构建成功、手机端类型 0 错误；throw-audit PASS；branch 33 / tmp-rule 32（HEAD 32 / 33，差异逐条核过：branch 多的 1 处是 mcp-tool-adapter 原有的 `!called.ok` 守卫（基线里本就没登记，函数改名后计数变了），tmp-rule 少的 1 处是删掉的带日期旧注释）；风格检查剩 2 条 INLINE_CANDIDATE 均为假阳性（`TurnToolManager.agentManager` getter 规矩写法、`WebsiteTool.queryRunnableSites` 两处引用）。用 HEAD 临时工作树对照：受影响范围 668 条，**只在工作区失败的用例 0 条**，通过数 571 对基线 555。
- 测试改动：`turn-tool-manager.test.ts` 按新形状重写（5 条）；`builtin-tools.test.ts` 描述改异步、MCP 同名覆盖语义改断言；`prompt-input` / `agent-prompt-layout-no-switches` / `prompt-usage` / `session-usage` 四个文件去掉 skillsReferencedNames；新增 `test/mcp/mcp-call-in-flight.test.ts`（3 条：完成分支、在途时按下落取消且协议被停、发起后立刻按下不发协议请求）。
- 死测试（基线就红，未扩大）：`tool-schema-descriptions` / `builtin-tools-from-registry` / `agent-tool-policy*` / `skills-tool-context-assembly` / `skill-tool` / `subagent-*` / `curl-tool` / `vfs-tools*` / `tool-runner-parallel` / `mcp/tools-registration` / `model-render-mcp-tool-result` / `model-request-tools-stream` / `agent-access-control` / `tool-registry`（注册的是旧形态 `{ name, ... }`）。
- 过程教训：Windows 上 run-tests.mjs 多目标里有一个路径不存在就整批不跑；对照基线时新增的测试文件不能出现在基线那侧的目标里；freshCore 会清行缓存，测试假件要在它之后 registerInternalRow。
- 下一步：回调改迭代器（chat / streamChat 拆开、流式返回可迭代的 InFlightRequest、删 CHAT:END；Hermes v1 真机已实测可行）。

user:
删（服务器编号拼前缀时多余的字符归一）。此前人家核实：MCP_ID_PATTERN = /^[A-Za-z0-9]+(_[A-Za-z0-9]+)*$/ 在创建时拦掉一切会被归一改动的字符，手机端表单同一个式子；工具名来自远端、存时不校验，归一只对工具名保留。

assistant:
- `McpToolSlug.toolName` 里 `serverId.replace(SLUG_CHARSET_PATTERN, "_")` 删除，前缀直接拼；工具名归一保留。`model-slugify-mcp-tool-name.test.ts` 两处用例改成合法编号（`big_server_v2` / `big_server`），中文用例改断言 `/^mcp__srv_+$/`。相关 37 条测试全过，类型 0 错误、构建成功、门禁同前（branch 33 / tmp-rule 32 / throw-audit PASS）。
- **事故与修复（重要教训）**：收尾删 HEAD 对照工作树（D:\Dev\Js\nm-base-wt，内含三个指向本仓库 node_modules 的目录联接 junction）时，联接没拆干净，随后的 `rm -rf` 顺着联接删掉了本仓库 `node_modules/.bin`（270 个命令行入口）和 `apps/mobile/node_modules` 全部内容，`nm-style` / `tsc` 等命令瞬间找不到。用 `npm install --no-audit --no-fund` 修复：lockfile 与 package.json 零变化，`.bin` 270 个、mobile 20 个恢复，核心包类型 0 / 构建 0、手机端类型 0、风格检查与三道门禁、相关测试 37/37 均与事故前一致（npm 顺带清掉了 371 个不在 lockfile 里的残留包）。
- 规矩（以后照做）：**Windows 上含 junction / 符号链接的临时目录，绝不用 `rm -rf`**。先用 `cmd /c rmdir <联接>`（不带 /s，只摘联接）逐个摘掉并 `ls` 确认摘干净，再用 `git worktree remove`；或者对照工作树干脆不建联接，直接用 `git stash` / 在同一目录跑基线。另：全局 `nm-style` 是指向已不存在的 `D:\worktree\error-channel-slim` 的旧联接，项目实际用的是 workspace 里的 `tools/nm-style`（`node_modules/.bin/nm-style`），别依赖全局那个。

user:
（贴 SubagentSession 整个类）就这么点代码，而且就一处使用，直接内联，并优化事件——发两个事件干啥？

assistant:
- 两个事件是给两个消费者的：`EVENT_SESSION_CREATE` 给手机端通用的「会话列表变了」通知器；`EVENT_SUBAGENT_CHILD_SESSION_CREATED` 给流式单元管理器按 parentSessionId 往父单元挂子任务卡。是同一个事实拆成两条，各带一半信息。
- 改成一条：删 `EVENT_SUBAGENT_CHILD_SESSION_CREATED` 与其载荷；`SessionCreatePayload` 从 `SessionRef` 别名改成接口，带可选 `parentSessionId`、`title`（task 派生的子会话带，手动建的不带）。
- `SubagentSession` 管理器整个删除（行 `subagentSession` 从 core-rows / core-set.port 摘掉）：task 工具里直接 `sessionManager.createSubSession` + 发一条 `EVENT_SESSION_CREATE`（`sessionId`、`projectId`、`parentSessionId`、`title`）。手机端 `session-stream-unit-manager.service.ts` 改订阅 `EVENT_SESSION_CREATE`，带 `parentSessionId` 与 `title` 才登记卡片；四个手机端测试的发布改成新事件与新字段；`public-model-events-allowlist.json` 去掉旧事件名。
- 验证：核心包类型 0、构建成功、手机端类型 0、该文件 eslint 0 error；events 导出快照通过；`public-subpath-allowlist` 里 model/agent、model/chat 两个快照的红是基线的（`PreludeCancelledRunResult` 早已不导出）；tmp-rule 从 32 降到 30（随文件消失的三条发现）；branch 33、throw-audit、namespace 同前。手机端四个改动的测试文件仍因基线的旧 API / core-shim 问题跑不起来，行为没能在测试里验证，只做了类型和 lint。

user:
（贴六段代码逐条点评）① skill 可用清单改成表格；② MCP 结果格式化对 agent 没区别，移除（overflowSink 留）；③ `this.container.get("mcpProtocolRepository")` 要 getter 风格；④ callTool 里 `invoke` 闭包 + 自建 AbortController 恶心，应直接透传下层的在途请求；⑤ `available` 钩子冗余（摘掉了 description 还会处理）；⑥ `Tool<Input = unknown, …>` 为何都是 unknown、ctx 为何不是 class、allowedPaths 工具自己能算不该传、task 的 parentSessionId 就是会话自己。

assistant:
逐条落地（未提交）：
- ① skill 描述：可用技能渲染成 `| skill name | skill description |` 两列表格，单元格里的 `|` 与换行转义；展示名与 name 不同时写成 `name（展示名）`。
- ② MCP 适配器：删 `Json.prettyJson(rendered, 300)`（JSON 美化）与 `TOOL_RESULT_LINE_WIDTH`；内容抽取（`McpToolResultRenderer`：content 数组 → 文本，image/resource 降级占位）、`isError` → TOOL_FAILED、超长走 overflowSink 都保留。`renderResult` 方法随后内联进 run 的结果回调（工具对象是字面量放不下方法，回调里收口）。
- ③ `McpManager.mcpProtocolRepository` 改成私有取值属性。
- ④ `callTool` 不再自建 AbortController / signal / addEventListener / `invoke` 闭包：用 `current` 握住当前这一次协议请求、`aborted` 记「按下过」，`abort: () => { aborted = true; current?.abort(); }`；两次尝试（首发与 404 重发）各五行直写；创建请求后若已按下立刻按下它。结果形态不变（完成 / 协议失败包在 Completed 的 Result 里，取消落 Cancelled）。测试 `mcp-call-in-flight` 第 3 条断言改成「协议请求一创建就被按下」（aborted 计数 1）。
- ⑤ `ToolDefinition.available` 删除；website 不再按站点摘除，没有站点由它自己的描述说明。`queryTurnTools` 少一个分支。
- ⑥ `ToolRunScope` 改成类：`constructor(readonly session: Session)` + 按会话算的 `allowedPaths` getter（`VfsRoots.sessionAllowedPaths(projectId, parentSessionId ?? id)`）。`VfsToolContext`、`BuiltinToolSubagentContext`、`TaskToolContext` 删除，六个文件工具与 task 工具的上下文类型统一是 `ToolRunScope`；task 的父会话 id 直接 `ctx.session.id`；`ToolWiring.requireContext(ctx.subagent…)` 一段删除；`queryTurnTools` 里 `const ctx = new ToolRunScope(session)`。`Tool` 的三个泛型去掉 `unknown` 默认值（没人裸用，编译零改动）。界面编辑通道「allowedPaths 不传 = 不限」的旧说法：全仓没有这样的生产调用方，工具只经智能体链路装配。
- 验证：核心包类型 0、构建成功、手机端类型 0；风格检查剩 2 条假阳性；branch 33 / tmp-rule 30 / throw-audit PASS / namespace PASS。受影响范围 725 条测试：625 过（= 上一轮 571 + 导出快照 54），100 败全是基线死测试（含 `tool-runner-abort`、`tool-runner-path-policy`：注册的是 `{ name }` 旧形态、调的 `ToolPathPolicy.readAllowedPaths` 早已不存在）。测试夹具 `mountToolRegistry` 改成带内置工具挂表（原来靠懒加载）。

user:
`...(declared.outputSchema != null ? { outputSchema: declared.outputSchema } : {})` 是干嘛的、有必要吗？→ 没必要就清理，类似的也清理。另外 `TurnTool` 接口改成 class，构造函数不能是对象袋（位置参数）。

assistant:
- 那个写法只是「有才带键」；全链只有 tool-runner 读 `tool.outputSchema != null`，仓库没开 `exactOptionalPropertyTypes`，直接写等价。
- `TurnTool` 改成类：`constructor(readonly name, readonly description: (session) => Promise<string>, readonly inputSchema, readonly outputSchema: ToolSchema | undefined, readonly run: (input) => InFlightRequest<...>)`，五个位置参数；`queryTurnTools` 里 `tools.push(new TurnTool(...))`，那一行的展开随之消失。`test/tool/tool-runner.test.ts` 仍按旧的对象字面量造工具（description 还是字符串），基线就死，未动。
- 核心包里这类「条件展开」约 110 处，**只清了内部管理层里读方按 `!= null` / `=== undefined` 判断的 5 处**：agent-turn 的 `completeChanges`（usage / extra）、website-api-key 的 `config`（apiKeyHeader / oauth）、read-tool 输出（lastLineTruncated 用 `? true : undefined`、nextOffset）、fs-command 输出（omitted）。**有意保留的**：错误参数对象（`AppError` 把 params 整个挂到 `details` 并转成 messageParams，键在不在会体现在日志 / 线上载荷里）、三家协议请求体与各种 schema 解码结果（线上格式、测试 deepEqual 逐字节比）、`{ ...current, ...(cond ? {k: v} : {})` 这种「条件覆盖」（改成 undefined 会把已有值冲掉）、curl 的 fetch 入参、api/model 层的视图对象。
- 验证：核心包类型 0、构建成功、手机端类型 0；受影响范围 725 条 625 过（与上一轮相同）、run-compaction 7/7；风格检查剩 2 条假阳性；branch 33 / tmp-rule 30。

## 第 22 轮（2026-01-03）管理器里写在方法体内的容器取值全部收成私有取值属性

- 负责人指出越层纠正那一轮有几处是直接 `await this.container.get("...")` 写在方法体里，要求同类全修。
- 做法与边界：类形式的管理器里，方法体内的 `container.get(...)` / `CoreContainer.get(...)` 一律换成私有取值属性（13 个文件、20 个新增取值属性，注释与既有的一致）；对象字面量形式的 helper 模块（`SessionPromptCaches`、`FileCache`、`WorkplaceDisplayAssembler`）在对象上加 `get` 取值属性。
- 有意不动的三处，因为 `this` 不是管理器实例：`ToolRegistry.builtins()` 是静态方法；`prompt-preview.manager.ts:68` 在 `PreviewThinkingContext` 的回调里；`render-prompt.manager.ts:150` 在独立函数里。这三处保留 `CoreContainer.get(...)`。`load-or-fill-file-cache.manager.ts` 第 88 行在自由函数里，同理保留。
- 教训：批量替换要先看每处的 `this` 指向谁；类型检查 25 个错误全部由此而来，逐处还原后归零。
- 验证：核心包类型 0、构建成功、手机端类型 0；725 条 625 过（与上一轮相同）；第二批 76 条 73 过，3 败为基线死测试（`skills-index-prefix` 缺导出、`skill-tool` 两个文件 import 已删文件）；风格检查 hygiene 2 条为假阳性；branch 33 / tmp-rule 30。

## 第 23 轮（2026-01-03）queryDefinitionBySession 搬到 AgentManager

- 负责人问「按会话解析智能体定义」为什么在 `TurnToolManager`。不在工具的事，搬进 `AgentManager`，放在 `queryMergedById` 后面；`TurnToolManager` 不再依赖 `agentManager`。
- 三个读口（预览、token 占用、会话用量）改成 `this.agentManager.queryDefinitionBySession(...)`，各补一个 `agentManager` 取值属性；`prompt-preview` 文件头的链路说明同步。
- 教训：这次又用脚本切代码，方法体里内层的 `}` 被当成方法结尾，把 `queryMergedById` 劈成两半，靠类型检查发现后用编辑工具修回。以后搬方法一律用编辑工具，不写脚本。
- 验证：核心包类型 0、构建成功、手机端类型 0；同一范围 725 条 625 过（与上一轮相同）；`turn-tool-manager` 测试 5/5（两条断言改从 `agentManager` 取）；branch 33 / tmp-rule 30。

## 第 24 轮（2026-01-03）回调改迭代器；build 只交 LlmRequestContent

- 提交：`5e2edb567`（工具解析拆出 `TurnToolManager`、管理器不再依赖服务层、依赖一律写成私有取值属性、子会话创建并入 `EVENT_SESSION_CREATE`）、`2a0c26f26`（描述按会话自查询、`TurnTool` 改为类、MCP 调用返回在途请求、取消走控制流）。
- 回调改迭代器（负责人定方向：流式别挂回调，用迭代器；返回值可以是在途请求本身）：
  - 协议端口拆成两个入口：`chat(req)` 交 `InFlightRequest<LlmChatResult>`；`streamChat(req)` 交 `LlmStreamRequest`（在途请求 + `next()`）。请求对象上的 `stream` 开关与 `onStream` 回调都删了；`CHAT:END` 删除，结果只从 `result` 等。
  - `LlmStreamRequest` 是 `InFlightStream<T, E>`（定义在 `api/common/cancel/in-flight-request.ts`，泛型、不引用 model 层）；放 model 层会被「仓储不当参数传」守卫的规则二抓（纯逻辑层不许有返回 Promise 的函数成员）。
  - 新增 `StreamQueue`（推、取、关）：请求落定那一刻关，等待里的 `next()` 立刻结束。收尾里的定型块先入队再关队列（`mapped.result.then(outcome => { queue.close(); return outcome; })`）。
  - 按停落「已取消」不带值；半截结果由运行循环用流式行里攒的块加沿途记的用量拼。Anthropic 按停时输入侧用量以用量增量交出；Gemini 按停时工具调用带签名定型——这两条各有测试钉着（`stream-request.test.ts`）。
  - 运行循环手写 `next()` 循环，没用 `for await`。
  - 测试迁移派了子代理：15 个文件迁到新入口全绿；新增按停三态 9 条 + `StreamQueue` 4 条。它抓到的两个回退已修。`llm-result-extra.test.ts` 不在它的清单里，人家自己迁了流式助手。
- build 只交 `LlmRequestContent`（负责人：`layout` / `renderContext` 是冗余，循环不该再拼一遍）：
  - `PromptInputManager.build` 内部做完全部后处理（渲染、工具描述求值、按区域导出归一、按协议剥历史思考、孤儿工具结果归一），循环拿到直接发。
  - `PromptInputBuilder`（纯逻辑层）退成「只备渲染上下文」的 `prepare`：不再收渲染函数和取工具的函数（守卫规则二）；`SessionPromptInput`、`PromptInputBuildParams` 删除。
  - `render` 读口保留给预览（带步序号语义；预览不再需要工具实体）。`SessionPromptInputBundle` 与评估入参里的 `layout` / `ctx` 删除——压缩评估根本不读它们，旧注释是过时的。
  - 工具描述的回合快照改由管理器记（`toolDescriptions` 按会话），请求设置每步现查。
- 守卫顺手修平：`ToolRegistry` 构造函数清空、构造时登记内置工具；`tool.ts` 的异步 `description` 成员登记进 `repo-as-parameter` 守卫的账本（负责人拍板的设计，注明理由）。
- 验证：核心包类型 0、构建成功、手机端类型 0；`nm-style check --changed` PASS；branch 33 / tmp-rule 30。受影响范围 927 + 417 条，与暂存后的 HEAD 对照：只在改完后失败的 0 条、修好 14 条。架构守卫剩 2 条红是基线（`abort-scope` 测试引已删模块、presentation 的 `attachment-chip` 导出快照）。
- 方法教训：对照基线用 `git stash` 跑同一范围再 `stash pop`，不再建带目录联接的工作树。
- 负责人随后指出：必传参数不该叫 `options`。`build` / `render` 改成位置参数 `(session, agentStepIndex, definition, tools)`，三个读口与测试同步；私有的 `prepare` 提为公开的 `render`（删掉单行转手的包装），`build` 从它起步。
- 顺手清掉 `turn-tool-manager.test.ts` 里一个 HEAD 就有的 NUL 字节（读文件工具因此拒绝读它）。
- 可见消息条数改成 SQL 计数（负责人：数行数不该拉整批消息回来再 `.length`）：mapper 里把 `queryByParams` 的 WHERE 抽成 `<sql id="queryByParamsWhere">` 片段，新增 `countByParams`（`SELECT COUNT(*)`），`gen:sql-mapper` 重新生成；端口、仓储、管理器、运行时服务各加一个 `countByParams`，运行循环改用它。新增 `test/chat/message-count-by-params.test.ts` 三条（hidden 三档与查询同口径、role / seq 范围、空 ids 与无匹配得 0）。
- 工具登记表搬进仓储层（负责人：这玩意应该放 repo）：`ToolRegistry`（manager）→ `ToolRepository`（`internal/domain/repository/tool/impl/tool.repository.ts`，进程内），行名 `toolRegistry` → `toolRepository`；方法按仓储命名 `queryByName / queryByNames / insertTool / deleteByName`（`list()` 生产零引用，删）。行登记进 `CORE_STICKY_KEYS`：它自称全局唯一，原来不是常驻行，事务范围容器里会取到一张没有 MCP 工具的新表。
- 对照基线的教训：涉 dist 血缘的测试（走夹具的），暂存对照时必须在 HEAD 上重新 `npm run build`，否则 dist 是工作区的、比较失真；用单文件做扫描面时目标必须存在， runner 遇到不存在的目标直接不跑、输出为空。
