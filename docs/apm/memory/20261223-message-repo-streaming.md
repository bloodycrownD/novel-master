---
date: 2026-12-23
topic: 消息仓储 / 管理器重写 + 流式增量落库 + 失败不落假消息
tags: [message, chat_message, repository, 流式落库, 重写]
---

## user

先澄清：上次重写的是 `message-checkpoint`（消息检查点），不是聊天消息本身。确认后要求重写消息管理器和仓储（照 mcp / skill 的 `queryByParams` / `updateByParams` 风格），并做此前定下的三条：流式增量落库（assistant 行提前插入、内容随生成更新）；失败不落「[生成失败]」消息，正文和错误分开，错误由前端展示；删流式登记表和 `agentTurnExtras`。

## assistant

### 先摸清的事实
- 内存流式登记表 `AgentStreamRegistryImpl` 全仓**只写不读**，手机端子会话页中途打开看到的半截文本靠手机端自己的内存单元（`SessionStreamUnit`），不是它。
- 失败提示界面两端早就有了（桌面输入框下错误 + toast；手机 `uiBridge.onError` toast）。假消息的唯一作用是把输入框的「连续 user 守卫」解锁。
- 消息仓储 20 个方法里 `countBySession` / `listBySessionOffset` 生产 0 调用，9 个 `list…` 只是条件不同。

### 消息仓储 / 管理器 / 服务面
- 实现改名 `MessageRepository`（文件 `impl/message.repository.ts`），端口 `MessagePort`。方法：`queryByParams`（一条语句，可选条件 sessionId / ids / role / hidden / fromSeq / toSeq / beforeSeq / limit / offset / descending；`hidden` 不传不过滤）、`queryById`、`maxSeqBySession`（空会话 0，发号由调用方 +1）、`insert`、`insertBatch`、`updateByParams(id, changes)`（选择性更新，content 同时清 content_encoding / content_blob）、`updateHiddenBySeqRange`（保留 prevHidden 的 CAS 条件和受影响行数）、`deleteByParams({ id?, sessionId?, afterSeq? })`（条件全空不删）。
- 「尾部 N 条再升序」由调用方拿 `descending: true` 的结果自己 `reverse()`；头投影 / 只取 id 的窄查询取消，投影固定全列。
- `MessageManager` 收成：`queryByParams`、`queryById`（查不到返回 null）、`append`、`updateContent`、`delete`、`fork`、`updateHiddenRange`（并 hideRange / showRange）、`truncateAfter`；为流式新增 `begin`、`complete`、`updateByParams`。
- 服务面只留 `MessageRuntimeService`（独立接口，行 `messageRuntimeService`）；`DefaultMessageService` / `MessageService` 生产零消费，删除。
- 两端调用点全部迁移（桌面 `handlers/messages.ts`、手机 `messages.service.ts` / 流单元 / 子会话页）。

### 流式落库（`AgentStreamRowCoalescer`，`internal/domain/component/agent/agent-stream-row.coalescer.ts`）
- 每一步：发请求前不插行；**首个内容增量到达时**插 assistant 行，之后增量节流写同一行（500ms，单写在途，在途期间只累积）；写失败只记日志。
- 一步结束先 settle（停定时器、等插行和在途写），最终内容以 `result.blocks` 为准调 `complete`（带用量 / 耗时 / provider，账本 usage_record 只在这里写）。没有建过行走 `append`。`complete` 改到 0 行（运行中被回滚 / 截断删掉）改调 `append`。
- 取消已吐过内容：对同一行 `complete`，不带用量。空回复：有行就把同一行收成「（本次生成无内容输出）」，没有行照旧 `append` 占位。
- 下一步的 `session.list()` 在 `complete` 之后，模型看不到自己没写完的行。

### 失败与两端
- `finishRunFailure` 不再落「[生成失败]」；已吐过的半截内容留在库里，一个字没吐就什么都不落；`EVENT_AGENT_RUN_FAILED` 照发。
- 输入框守卫：桌面 `deriveComposerSendState(lastMessage, lastRunFailed)`（`ConversationPanel` 持状态，开跑 / 切会话复位）；手机 `ComposerSendState.derive(..., lastRunFailed)`（`ChatTabProvider` 按单元 `status === 'failed'` 置位，切会话 / 进入 starting·running·finished·interrupted 复位）。
- 手机缓存：运行中非 force 回源不再写 `SessionViewCache`；step commit 接管时清该会话缓存后 force 回源。
- 桌面：运行中若尾条 assistant 的正文 / 思考正好是当前流式内容的前缀，就从列表里隐藏它，只留流式气泡（前缀启发式，防重复显示）。
- 子代理失败不依赖假消息：`runChildAgent` 返回错误直接作为工具结果交回父代理。

### 删除
`agent-stream-registry.manager.ts`、`agent-stream-registry.port.ts`、登记行 `agentStreamRegistry`、`CoreSet.agentTurnExtras`、`CORE_OPTIONAL_KEYS` 里的 `agentTurnExtras`、`AgentTurnDeps.streamRegistry?`、桌面 `register("agentTurnExtras")` 与删会话时的 `unregister`。

### 验证
核心 typecheck / build、两端非测试代码零错误，八项门禁全过。旧测试按既定口径未修。**未做运行验证**（流式落库、失败解锁、手机缓存都建议真机 / 桌面各点一遍）。未提交。

### 遗留
- 子代理压缩已打开但未运行验证；`EphemeralOverlayAgentSession` 全仓走不到，是死代码可删。
- 桌面失败提示与手机 toast 是临时的，没有持久化的错误 UI。

## user

提交。另：chat 有一部分（比如 message 管理）应该放 message 包而不是 chat 包。搬目录是机械改动，用脚本做。`model-fetch.manager.ts` 的 `startFetch` 只有一处引用，内联；用 if 不用三元。

## assistant

- 已提交 `c902836ec`（仓储重写与流式落库改在同一批文件上，合成一个提交）。
- 包归属核查：核心包里没有 message 包，`chat` 是七层目录的桶。`repository/chat` 只有消息仓储；`manager/chat` 17 个文件混着消息、会话输入、提示词组装、用量统计四类。引用面：`api/model/chat` 约 229 个非测试文件、`component/chat` 约 97 个。两端自己的 `service/chat` / `features/chat` 指聊天界面，不动。建议等运行循环重写后用脚本搬（按 message / 会话输入 / 提示词 / 统计分家），负责人倾向现在就用脚本做，**尚未开工**。
- `ModelFetchManager.fetchByProviderId`：`startFetch` 内联，`??` 改 if，两处失败分支按门禁翻成肯定条件。在途表登记必须同步完成（否则并发调用重复发请求），所以方法保持非 async、用 `.then` 接回调。未提交。

## user

`manager/message-checkpoint` 改名成 `message`，然后把 chat 里属于消息的东西搬进去（机械改动，用脚本）。内联那处可以提交。

## assistant

- 内联已提交 `1a26a84d5`。
- 搬运用脚本一次做完，**未提交**。各层 `message-checkpoint` 目录全部改名 `message`（管理器、组件、领域模型、仓储、服务出口、测试目录、生成的 SQL）。从 `chat` 搬进 `message` 的：管理器 7 个（message、message-fork、message-deletion-chain、message-floor-compensation、message-transcript-effects、fork-copy-seeder、rollback-with-draft）、消息仓储、组件 6 个（message-content.parser、chat-message.classifier、attachment-path-calculator、message-body-text-formatter、message-metadata-reader、rollback-confirm）、领域模型 message-usage、api/model 的 8 个数据文件、api/service 的 message-runtime 与 message-transcript-effects 实现及端口。
- 留在 `chat` 的（不属于消息）：输入框扫描与草稿、批注草稿、会话提示词输入、聊天链接跳转、流式速率公式与采样器、用量统计、附件芯片与工具卡摘要、提示词装配与预览、会话复制、`session-agent-config` 与 `project-agent-config`（后两个本该归 session / project / agent，未动）。
- 出口分家：新建 `@novel-master/core/model/message`（出口文件 `api/model/message/index.ts`），`model/chat` 出口不再转出消息符号；`@novel-master/core/service/message-checkpoint` 路径变成 `@novel-master/core/service/message`，并新增转出 `MessageRuntimeService`、`MessageTranscriptEffectsService`（端口文件 runtime-slice.port.ts 仍留在 service/chat/port，Session 与 Message 两个切片共用一个文件，未拆）。两端共 126 个文件的出口导入按符号拆成两条。
- 改写规模：326 个文件，其中 67 个是搬动。门禁基线、package.json 的 test:msg、gen-sql-mapper 的落点一起改了。`docs/` 下的文档没改，仍是旧路径。
- 脚本踩的坑（下次照做）：Windows 目录改名可能被进程占着报 Permission denied，让负责人退出占用进程后重试，或逐个文件 `git mv`；`os.walk` 返回的反斜杠路径要先换成 `/` 再当字典键；整体还原内容时 `git status --porcelain` 的未暂存修改是 ` M`（首列空格），解析要按两列状态位走，否则会把手工改过的配置脚本一起漏还原；拆 import 时「留下的一条」必须继续指向原出口。中途有三轮坏改动，最后是把全部内容还原到 HEAD 后用修好的脚本从头跑一遍才干净的。
- 验证：核心 typecheck / build、两端非测试代码零错误，八项门禁全过。未做运行验证，未提交。

## user
发现 `message.manager.ts` 依赖八个行且多数不是仓储，不是增删改查：`queryMergedByProjectId` 式的连带逻辑堆在管理器里；要求先只把 query / update 重写干净，写消息的事务编排由负责人自己审。

## assistant
- 盘点：真正的增删改查只有 `queryByParams` / `queryById` / `updateByParams`（各 4 行转手）；`append` / `begin` / `complete` / `updateContent` / `delete` / `updateHiddenRange` / `truncateAfter` 每个拖 4~7 个依赖，重复的是「查会话在不在、碰会话更新时间、清提示词缓存与工具计数缓存」，另加用量账本、检查点。生产调用方只有 `DefaultMessageRuntimeService` 与 `message-floor-compensation.manager`。
- 墙：`api/service` 下没有任何开事务的先例，事务只能由管理器开；`append`（消息 + 账本 + 会话时间同事务）和 `truncateAfter(null)`（查出写集合再删）搬不进服务层。给了负责人三个方向（拆掉跨表事务由服务顺序编排 / 拆两个管理器 / 只换成调各领域入口），负责人选「先只做 query / update」。
- 本轮只改 `updateContent`：去掉事务壳和更新前的存在性查询，单条 UPDATE 自身原子、没改到行即不存在；两种缓存失效原样保留。
- 验证：核心 typecheck 零错误，`nm-style check --changed` 与 `branch --gate` 通过。未提交。

## user
- 问 `queryByParams` 带的 `LongTaskHooks` 是不是耗时行为需要的。
- 贴出仓储里的 `mapRows`（分片解析 + 让步 + 判停）：「repo 怎么有这种逻辑？搬出来，用 component 或者什么在 manager 处理」。
- 要 `chat_message` 的 schema，看哪些字段是 JSON、哪些是压缩。

## assistant
- hooks：查询 SQL 本身不慢，慢在逐行 `JSON.parse`；全会话读（压缩评估、提示词输入、压缩编排三处传了 hooks）需要片间判停；`run-agent-turn.service.ts:879` 的 `limit: 1` 查询传 hooks 是多余的，未改。
- 更正：正文不是压缩存储。`content_json` 明文 blocks JSON；`content_encoding` / `content_blob` 两列恒 NULL、读路径不认，是历史列。JSON 列：content_json、raw_json、attachments_json。
- 搬迁：新建 `component/message/message-row.codec.ts`（`MessageRowCodec.toParams` / `fromRow`）；仓储 `queryByParams` 改为返回 `Result<Row[]>`，只做 SQL，340 行 → 193 行；分片解析（片大小 50、片间判停再让步、去掉无让步直通分支）放进 `MessageManager.queryByParams`，经 `yieldFn` 条目取让步函数；6 处直接调仓储列表读的管理器（会话复制、分叉、回滚两处、截断尾巴、清空会话分支）改调管理器 / 直接取行编号。
- 未动：`insertBatch` 的分片写（参数按片构造、片间判停、throw 触发回滚）仍在仓储里，唯一生产调用方是 fork-copy-seeder 且在外层事务内。
- 门禁：核心 typecheck / build、桌面零错误；`branch --gate` 过；`nm-style check --changed` 报 4 条 `INLINE_CANDIDATE`，全是单次使用的依赖取值属性——准则 3.11 第 420 行要求「只有一个使用点也照写取值属性」，工具 `judgePrivate` 的单引用分支不调用 `isPickerGetter`，已提交的 `session.manager` 同形态同样报。未改工具、未登记假阳性清单，待负责人定。未提交。

## user
- `content_encoding` / `content_blob` 两列早就废弃，移除。
- 问：`content_json` 的作用是什么，反正都由 `raw_json` 翻译而来、性能也差不多，为什么不只存 `raw_json`？
- 问：`provider_id` 干什么用，不是有服务商名称了吗？
- 问：JSON 解析很耗性能吗？直接查 5000 条消息再解析，非常耗性能吗？

## assistant
- 删列：mapper 去掉两列（写侧 21 → 19 列）、`MessageRowCodec.toParams` 去掉两个键、`resources/sql/schema/chat.sql` 去掉两列、列对齐登记去掉两条、新增迁移 `chat-message-drop-content-blob-v1`（探测两列还在才删；`content_blob` 仍有非空行的库不删）并登记到 `SCHEMA_MIGRATIONS` 末尾；`gen-sql-mapper` 重新生成且 `--check` 通过。在 better-sqlite3 3.49.2 上实测 `DROP COLUMN` 成功。仓库里已没有把老压缩行转明文的代码，读路径只认 `content_json`。
- raw 的实情：写入只有「调用方在 append / begin / complete 的选项里传 raw」一条通道，全仓生产代码没有任何调用点传它；三处读 `raw.metadata.kind` 的地方（`user_vfs_action` 等）只对老数据有意义。所以 `raw_json` 不是模型原始响应的常态存储，新消息恒为空；`content_json` 也不是从它翻译来的。
- provider_id：`provider` 列是服务商显示名的快照，`provider_id` 是配置编号的快照，统计页按「服务商 × 模型」分组与筛选用它（改名 / 删除服务商后历史行仍能归到同一组）；模型字段注释写明用途。是否删由负责人定，未动。
- 实测（开发机 Node 22，`MessageRowCodec.fromRow`，5000 条，取 5 轮中位数）：正文约 1100 字符 / 条时，只 `JSON.parse` 正文 11ms、完整解析 102ms；约 4400 字符 / 条时，`JSON.parse` 26ms、完整解析 119ms；分片循环本身开销 4~10ms。`JSON.parse` 本身很快，耗时在解析后的逐块校验与对象构造上；手机大约慢数倍，未实测。
- 验证：核心 typecheck / build、桌面、手机（滤掉测试、网页层、测试工具后）零错误；`branch --gate` 过；`nm-style check --changed` 仍是那 4 条单次使用取值属性。未提交，迁移未在真实应用启动链上跑过。

## user
- `raw_json` 没人写，删除，不需要保留。
- 问：数据统计不是有单独的表吗，为什么走消息上的 `provider_id`？
- 问：JSON 解析快、校验组装慢，是 new 对象耗性能还是校验耗性能？

## assistant
- 先认错并修掉上一轮的漏改：删 `content_encoding` / `content_blob` 时只改了 mapper 的列清单，`insert` 的占位符与 `insertBatch` 的问号仍是 21 个，列数与值数不齐，一插消息就会失败；类型检查查不出。现已对齐为 18 列（含后续删 `raw_json`），并用真实 SQLite 验证两种插入。
- 删 `raw_json`：迁移改名为 `chat-message-drop-legacy-columns-v1`（同时删三列；先查哪些历史列还在，`content_blob` 在且仍有非空行时不删压缩两列；修过一个 bug：只剩 `content_encoding` 时去数压缩行会报列不存在）。模型去掉 `raw` 字段，`message-metadata.ts` 与 `message-metadata-reader.ts` 删除，`ChatPartsService.read` 与 `MessageMetadata` 类型出口删除，分类器、VFS 两段识别（只剩按内容判定）、LLM 导出归并（去掉 VFS 语义段与 OpenAI 的 tool_turn_bridge 过滤，`normalize` 不再收 protocol 参数）、各内存会话与追加选项、仓储与转换组件、`db-maintenance` 的体积统计同步修改；桌面端去掉 `ChatMessageDto.metadata` 与 `MessageMetadataDto`。共改 28 个文件、删 3 个文件。
- 验证：核心 / 桌面 / 手机（滤测试、网页层、测试工具）零错误；用最小驱动适配器把真正的迁移模块、仓储、模板层跑在 better-sqlite3 上，新库、老库（压缩列为空）、老库（压缩列有数据）、只剩部分历史列四种情况全部通过（插入、批量、更新、按编号查、列表查）；`gen-sql-mapper --check`、`branch --gate` 通过。
- 性能拆解（5000 条、约 1550 字符/条）：只 `JSON.parse` 11ms；加逐块校验 50ms（校验约 35~38ms）；完整转换 111ms。校验阶段会重建一份内容块对象并为每个字段包一层 `Result`；之后还要造用量对象和分类器实例。慢在每条消息被反复造对象，不在 `JSON.parse`。未改。
- `provider_id`：统计的 SQL 全部查 `usage_record`；消息上的 `provider` / `provider_id` / `model_name` 唯一读者是写消息时生成账本行的 `UsageRecord.buildFromMessage`，是「运行 → 消息 → 账本」的中转快照。是否连消息上的这三列一起删，待负责人定。
- 门禁遗留：4 条单次使用的依赖取值属性（准则 3.11）；`LlmExport.normalize` 只剩一个调用方但它是登记行入口；`composer-send-state.ts` 三个函数与 `PromptBuilder.assemble` 的提示是存量，因本轮动过这些文件才进入扫描范围。未提交。

## user
- 可以分批提交；`provider_id` 删除。
- 要看校验逻辑与对象构造逻辑在哪。

## assistant
- 提交：`65271d314`（仓储列表读只出存储行 + 删三个历史列 + 桌面去掉 metadata；三处在同一批文件上叠着改，拆不开）、`bfb10cf17`（记忆）、`2dcace024`（删 `chat_message.provider_id`）。
- 删 `provider_id`：运行循环收口时本来就把 `providerId` 和用量一起传进来（`agent-runner.manager.ts` 调 `session.complete`），所以追加 / 收口的选项保留 `providerId`，只随用量记进 `usage_record`；`UsageRecord.buildFromMessage(message, providerId)` 增参；模型、分类器、转换组件、仓储端口、内存型会话、补列登记同步去掉；迁移探测名单加 `provider_id`；写侧 17 列。
- 验证：核心 / 桌面 / 手机零错误；真实 SQLite 上跑真正的迁移模块、仓储、模板层，新库、老库（压缩列为空）、老库（压缩列有数据）都通过，账本行能直接拿到服务商编号；`nm-style check --changed` PASS、`branch --gate` PASS。
- 给负责人的代码位置：校验在 `message-content.parser.ts`（`requireString` 30-33、`parseValue` 36 起，逐块 `switch` 里每块 `push` 一个新对象）；构造在 `message-row.codec.ts` 的 `fromRow`（45-77，用量对象七个条件展开 + 再造一个普通对象）和 `chat-message.classifier.ts` 的构造函数（30-42，把普通对象逐字段抄到类实例上）。
- 脚本教训：长脚本必须用写文件方式落盘（heredoc 会被截断）；注释续行缩进各文件不同（1 / 3 / 5 个空格），锚点不要手写前导空格，改用按位置切或按行首正则；`^` 行首匹配要开 `re.M`。

## user
- 质疑 `MessageContentParser` 复杂；认为 content_json 把三家协议混着解析，想按协议拆解析器；认为 `ChatMessageClassifier` 命名和 `content-block.ts` 模型都脏；三个 `*-protocol.repository.ts` 应内联并与 message 一起优化。
- 问 thinking 与正文是否存在一起、思考与加密思考为何拆开、图片块从哪来；问一条消息是否只有一个 content_json。
- 同意先定内容块模型；要求逐字段列表（异步代理）。

## assistant
- 结论：`content_json` 存的是应用统一的块格式，不是三家协议混存；协议互转已在 `llm-protocol/impl/<协议>/*-content-mapper.ts`（接口 + 三实现 + `LlmProtocolManager` 分发已存在）。按协议拆读路径解析不可行：用户消息 / 工具结果行没有协议，且会话可中途换协议，存储必须协议中立。
- 一条消息一行、一份 `content_json`、一个 `{ blocks: [...] }`；工具结果是一步一条 `user` 行、内含多个 `tool_result` 块（`agent-runner.manager.ts` 调 `session.append("user", { blocks: toolResults })`）。
- 更正：之前说「图片块是用户附的图片」是错的。用户附图走 `attachments_json`（`MessageAttachment`），正文按文本补水；没有任何生产代码为用户消息造 image 块，只有 OpenAI / Anthropic 的响应解码能产出，Gemini 出站直接拒绝——image 块实际处于「几乎不可达」状态。
- 字段读写统计（异步 Explore 代理，抽查过）：见下一轮汇报。
- 发现一个真 bug：工具代码会写 `tool_result.meta.failureReason`，但 `MessageContentParser` 重建块时只保留 `subagentSessionId` 与 `skillRef`，该字段落库前就被丢掉；全仓也没有读者。
- 未改代码，等负责人定模型形状。
