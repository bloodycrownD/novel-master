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

## user
- 工具结果块：`ok` 是否需要持久化（应实时计算）；工具应有统一输出结构（参考 web：`{success,msg,data,source}`），方便映射为提示词；问 `summary`、`meta` 是干什么的、为什么要存；`content` 不应是预先格式化的文本，而应存结构化结果、用的时候再格式化（如 read 带行号）。
- 问两个 `thinkingSignature` 为何「同名」；图片块与思考签名符合协议应保留；问 `failureReason` 是干什么的。
- 提出底表存 raw json、读时按协议转成 message 对象；工具结果与三家关系不大、与 nm 自身关系大，其格式统一是合理的。

## assistant
- 查证：工具执行结果没有标准形状（`ParallelToolOutcome` 成功态是 `{ ok: true, output: unknown }`，各工具自定）。落库的 `tool_result.content` 是 `ToolOutput.formatForLlm(output)` 在执行时生成的文本（按输出形状猜是 read / grep / curl…）；`ok`、`summary`、`meta` 都是从这个随后被丢弃的 `output` 派生出来才落库的。老行没有 `ok` 时靠 `Error:` 前缀推断。
- `summary`：工具卡片上的一行界面提示（如 `12 lines`、`truncated · 30/200 lines`、`ok`），三家适配器都不读。`failureReason`：子代理被用户中断时工具标失败并带原因，目前落库前被解析器丢掉。
- 两个 `thinkingSignature` 不是 bug，是同一个概念（原样带回的协议签名）挂在思考块和工具调用块两种块上；Gemini 两种部件都带，Anthropic 只有思考带。
- 看法：工具结果存 nm 自己的结构化 Result、用时再格式化 —— 同意；模型生成的部分存厂商原始格式 —— 不建议（会话可换协议、流式先写后到、厂商格式会变），建议保留统一块格式并加协议私货槽。
- 未改代码，等负责人定 Result 的形状。

## user
- 反驳「厂商格式会变」：厂商基本不变，nm 自己变的可能性更大。
- 指出人家把持久化与内存混为一谈：落盘存厂商原始 json，内存对象是 nm 自己的协议，两者可以分开。
- 流式写入可以自己拼出 raw。

## assistant
- 认错：第 1 条理由不成立（撤回）；第 2 条是把两件事混了——负责人同意内存里保留中立对象，设计是把「厂商格式 → 中立对象」从写入时挪到读取时，并不取消中立对象。该设计还顺带消掉了「协议私货渗进块模型」的问题（签名等天然留在 raw 里）。
- 仍然成立的考虑：流式期间要先拼出 raw 再落库，拼接本身是各协议各自的活；被编辑过的模型消息行会变成 nm 格式，需要显式格式标记而不是按角色推断；存量数据是 nm 格式，打上标记即可继续用现有解码器。
- 未改代码。

## user
- 纠正：用量、日志概率不是「用不上」，是 nm 自己没存。
- 提出消息表加 `protocol` 列（取自服务商的协议）；指出两个方案都合理：存 nm 自己的格式则读取只需一次 JSON.parse、应删除整个 MessageContentParser；存厂商 raw 则写入简单、解析放在读取。从性能看存自己的格式没问题。

## assistant
- 认错：不该替负责人判断厂商返回的哪些字段用不上。补充事实：用量现在没有丢（解析进用量列与账本），日志概率等其余字段确实在写入时被丢。
- 看法：两方案性能差距很小（此前实测 5000 条：纯 JSON.parse 11ms，现有完整流程 111ms），不构成决策依据；差别在改动面与保真度。推荐存 nm 自己的格式：删解析器、去掉读取时的包装与校验，把「厂商 → nm 格式」做成写入时唯一一处转换，并先盘清厂商返回里哪些字段现在被丢、要不要留。`protocol` 列在此方案下只作记录用途。
- 未改代码，等负责人定方案与要保留的厂商字段。

## user
- 确认耗时在对象构建而非 if 解析；质疑「用户编辑过的模型消息会变成 nm 格式」；指出即便存 nm 格式，流式也得解析各家格式（`openai-sse-parser.ts` 就是）。

## assistant
- 确认：5000 条实测 JSON.parse 11ms、加校验 50ms、完整 111ms，多出的都在重建对象与包装；但方案 B 读取时「厂商 → 中立」的映射成本未单独实测，「两个方案差不多」是推断。
- 更正：「编辑后变成 nm 格式」是人家假设的最省事实现，不是必然——也可以按厂商结构把文本写回 raw，只是那又是一段每家各写的代码。
- 更正：流式的厂商格式解析两个方案都需要，现有三个 `*-sse-parser.ts` 已经是每家一份并直接产出 nm 块与流事件；方案 B 的差别只是让它们额外按厂商形状攒一份 raw，不是凭空多出一类工作。
- 未改代码。

## user
- 要求实测对比：自己格式 `JSON.parse` 后直接组装消息对象，对比「解析厂商原始 json 再转换、再组装对象」；模拟即可。

## assistant
- 实测（开发机 Node，5000 条，7 轮取后 5 轮中位数，映射为简化模拟、不含校验）：
  - 典型回复（思考 + 正文 + 2 个工具调用，约 1.7KB）：只 JSON.parse 18.8ms；方案 A 19.1ms；方案 B Claude 19.7ms / OpenAI 24.8ms / Gemini 22.0ms。
  - 纯文字回复（约 0.58KB）：只 JSON.parse 5.5ms；方案 A 5.6ms；方案 B 6.0 / 4.5 / 5.2ms。
- 结论：两方案读取耗时差在每 5000 条 1~6ms，属于噪声量级；性能不构成决策依据。OpenAI 略高是因为工具参数在 raw 里是 JSON 字符串、要多解析一次。此前 111ms 的完整流程里多出的近 100ms 全在校验重建与包装，两个方案都会去掉。
- 未改代码。

## user
- 追问：raw 方案真的能把「逐字段校验并包结果对象」和「包装类实例」去掉吗？

## assistant
- 补测（Claude 原始格式、典型回复 4 个块、5000 条）：不校验直接转换 19.4ms；保留逐字段校验并包结果对象再转换 20.7ms，只多 1.3ms。
- 更正：之前把「加校验 50ms - 纯解析 11ms」的差值归到校验头上，是在另一批构造数据上测的，块数不明、脚本已不在，归因不可靠；新测说明逐字段校验本身很便宜。111ms 里真正贵的是同一条消息被反复构造多遍（校验时重建一遍、用量与消息对象一遍、包装类再抄一遍），不是校验。
- 结论：包装类两个方案都能去掉；校验在 raw 方案里不必去掉、也不该去掉（三种外部形状、旧行由旧版解码器写入），保留的代价可忽略。
- 未改代码。

## user
- 觉得现状写得很脏但「应该是有理由的」，猜测多层对象包装是因为不信任协议。

## assistant
- 翻注释与提交史得到的来历：解析器 2026-05-26 以「strict parsing」引入；之后每遇一次数据问题就往读取里加一条规则——2026-06-04 丢弃空文本块（自家 GLM 只出推理的追加曾写入 `text: ""`）、2026-06-10 补回被解析器白名单丢掉的思考签名、2026-06-11/12 持久化 `ok` / `summary` 并对类型不对的报错、2026-09~10 `contentRef` 先加白名单后删除改为「未知字段静默忽略」。包装类是 2026-10-25「promote ChatMessage to domain class」的 DDD 重构产物，与信任无关。
- 结论：不信任协议只是其一，且用错了对象——解析器校验的是自家内存对象（写入）与自家落库数据（读取），真正的外部数据在适配器边界另有校验。它实际同时承担了三种角色：边界校验器、隐藏的历史数据迁移机制（格式每变一次就往读取里加一条修补规则）、按编码约定逐字段包结果对象。
- 未改代码。

## user
- 让人家看 omz 是怎么存 message 的，是否同时存了 raw 与自己格式两份。

## assistant
- 只读查看 `~/.omz/cli/db/db.sqlite`（9.4GB，28 张表）得到：只存 omz 自己的格式，没有厂商 raw。
- 结构：`message`（id、session_id、sequence、time、`data` JSON：role、modelId、providerId、tokens、cost、parentID）+ `part`（每个部件一行：`text` / `reasoning` / `tool` / `step-start` / `step-finish`，各带 `data` JSON 与 sequence）；用量另有 `turn_usage` / `model_usage` / `tool_usage` 表。
- 厂商私货放在按厂商名分的槽里：思考部件 `metadata.anthropic.signature`。即「中立格式 + 按厂商分槽」的方案 A。
- 工具部件存的是 `state`（status、结构化 `input`、字符串 `output`、`title`、截断元数据、起止时间），输出仍是已格式化的字符串，不是结构化 Result。
- 一条 assistant 消息可跨多次模型调用（step-start…step-finish 可重复出现），与 nm「每次回复一行」不同。
- 看不到 omz 的读取代码，无法判断它读时是否校验。
- 未改代码。

## user
- 总结方案 A 的真正优点：只在 insert 时做一次格式转换，其余 query / update 等所有路径都只需 `JSON.parse`；方案 B 则除了插入以外每条路径都要管格式。

## assistant
- 同意，并补充：读路径和改写路径很多（提示词组装、界面列表、尾页、单条、分叉、复制、压缩、导出、用量统计、死循环检测等），B 意味着每一条都要先认识三家格式，且新旧两种格式的行要长期并存；解码失败在 A 里只发生在收到响应当下（可重试），在 B 里会落到之后每一次读取上。
- 未改代码，等负责人确认是否定方案 A。

## user
- 要先看定好的 content json schema。

## assistant
- 说明了现状定义（`api/model/message/content-block.ts`）与讨论中已达成的改动，并给出草稿：保留 text / thinking / redacted_thinking / tool_use / image；tool_result 改为 `{ toolUseId, result: { success, message, data, source } }`，去掉 `ok` / `summary` / `meta`；厂商私货放按厂商分的 `vendor` 槽（照 omz）。
- 标出仍未定的：Result 四个字段的含义（尤其 `source`）、给模型看的正文如何从 `data` 生成、界面信息如何从 `data` 取、存量 `tool_result`（只有文本、没有 `data`）的兼容、`data` 的截断。
- 未改代码。

## user
- 对 schema 草稿的拍板：`source` 其实是工具名（为方便前端适配，保留）；老数据不做读取兼容，迁移时伪造 `result`；移除 `image` 块；`tool_result` 通用，其余块是各协议特有；块设计打平为 `{ type, protocol, ...属性 }`，用 type 加 protocol 区分，不要嵌套对象。并质疑大结果截断场景是否存在。

## assistant
- 认同打平设计（有 `protocol` 后签名可统一叫 `signature`，不需要按厂商分槽）；建议 `tool_result` 也打平。
- 核实截断：`TOOL_OUTPUT_MAX_BYTES` 50KB、`TOOL_OUTPUT_MAX_LINES` 2000、单行 2000 字符，作用于工具输出本身（read / grep / glob / ls 等），所以 `data` 也受限，该场景基本不存在；但限额是各工具自行套用，无统一兜底。
- 未改代码。

## user
- 拍板：`protocol` 五种块都带（未来需要，迁移好处理）；加密思考块不并入思考块。并问还有什么问题。

## assistant
- 给出定稿草稿，并列出剩余待定：给模型看的正文如何从 `data` 生成；`message` 与 `data` 的分工；加密思考块上存了但从不回传的签名去留；界面提示信息从 `data` 取时老数据没有的问题；存量图片块迁移时如何处理；各工具统一返回 `ToolResult` 的改造范围。
- 未改代码。

## user
- `protocol` 写在哪些块上无所谓，未来需要再加、迁移也好处理；加密思考是否并入思考块取决于 Anthropic 是否同时支持普通 thinking；问还有什么问题。

## assistant
- Anthropic 两种都有（普通 `thinking` 带文字和签名；`redacted_thinking` 只在被安全系统拦下时出现），所以保持两种类型不并。
- 剩余未定：各工具 `data` 的形状与「给模型看的文本」如何从 `data` 生成（现有 `ToolOutput.formatForLlm` 可承接）；日志概率等非内容字段要不要留、留在哪；子会话编号、技能引用要从相关工具的 `data` 里取。
- 未改代码。

## user
- 要看厂商响应里没被读取的非内容字段有哪些；提出工具结果解析器应随工具注册写在 `manager/tool`；让写 spec，且 spec 要有项目结构，用来审设计思路。

## assistant
- 派 4 个只读探索代理（厂商字段、工具注册与结果流、消息读写各层、适配器与其他持久化副本），抽查了三条关键结论后落盘 `docs/Iterations/message-content-model-v2/spec.md`（待负责人确认）。
- 探索要点：Gemini 流式解析解析了用量却从未赋给最终结果（`gemini-sse-parser.ts:117`）；内容序列化有两处（行转换组件与仓储 `updateByParams`）；工具接口上没有结果格式化成员，格式化在 `format-tool-output.manager.ts` 按输出形状猜；`tool_result` 的 `ok`/`summary`/`meta` 三家适配器都不读，只有界面和提示词预览读；消息行的 `provider` 列在 assistant 行上存的就是协议名；JS 改写行的迁移有先例（`vfs-unified-path-v1/agent-materializer.ts`）。
- spec 结构：工具接口加 `result: { fromOutput, forLlm }`；新增 `MessageContentCodec`（只做 `JSON.parse` 加损坏兜底）、`message-content-queries.ts`（原包装类 7 个方法）、`ToolResultText.forLlm(block)`；迁移 `chat-message-content-blocks-v2` 一次性伪造新形状；分四个阶段共 17 步。
- 待负责人定：非内容字段留哪些（建议留停止原因、拒绝、安全拦截原因）、适配器文件是否改名、OpenAI 纯文本快捷路径是否保留。

## user
- 纠正 spec：工具结果不走「转换后再存」，工具输出原样存（方案 B），因为给模型看的文本可能是带行号这种加工过的，必须保留原始内容；外部块仍走方案 A。
- `success` / `message` / `data` 三个字段合成一个 `Result`：块为 `{ type: "tool_result", toolUseId, tool, result }`。
- 界面的一行短话因为存的是原始输出，读取时实时算。
- 问厂商响应里没读的非内容字段是挂在块上还是消息上。

## assistant
- 重写 `docs/Iterations/message-content-model-v2/spec.md`（待确认）：`tool_result` 只剩 `toolUseId`、`tool`、`result`（项目现有 `Result`，`toJSON` 落成 `{ ok, value }` / `{ ok, error }`）；工具注册带 `{ forLlm, summarize }` 两个纯函数；`value` 是字符串就原样给模型和界面（覆盖 MCP、网站抓取、迁移老行）；迁移把老的成功正文放进 `result.value`，失败正文去掉 `Error:` 前缀放进 `error.message`。
- 回答：非内容字段多数挂消息（停止原因、拒绝说明、拦截原因、用量细分），只有 Anthropic 引用、OpenAI 批注和日志概率挂块。

## user
- 拍板：消息行加一列 `extra` 存放，留人家建议的那些字段。

## assistant
- spec 增补「八、消息行加 `extra_json` 列」：`stopReason`（归一为 stop / max_tokens / blocked / tool_use）、`stopRaw`、`refusal`、`safety`、`reasoningTokens`、`cacheHitTokens` / `cacheMissTokens`；适配器流式与非流式都产出 `LlmChatResult.extra`，运行循环落库时写入；加列走现有的列对齐机制（`schema-column-alignments.ts`），映射改 `chat-message.mapper.xml` 后重新生成。本次只存不展示。
- 仍待负责人确认 spec。

## user
- 代码风格要照 `nm-tmp-rule` 与 `nm-code-style`；仓储用 `queryByParams` / `updateByParams` 这种风格；其余没意见。

## assistant
- 对照两份规矩改了 spec：解析器改成按工具名登记的 `tool-result-formats.registry.ts`（住组件层，因为适配器在仓储层取不到管理器层的工具定义），入口 `tool-result.formatter.ts`；`Tool` 接口不加成员；`build-tool-result-block.manager.ts` 和 `format-tool-output.manager.ts` 删除；包装类改成一组查询函数、文件沿用 `chat-message.classifier.ts`，`applyTextEdit` 并进 `ChatPartsService`；消息仓储方法不增不减，`extra_json` 进现有语句。
- 新增「代码风格约束」一节与门禁清单。相邻问题记下不改：`queryById`、`updateHiddenBySeqRange`、用量统计的裁列语句。

## user
- 「没事，开工吧，反正我之后还会再 CR 的」——确认 `docs/Iterations/message-content-model-v2/spec.md`，开始实现。

## assistant
- spec 已确认，进入开发。

## assistant
- 开发编排进行中（状态在 `docs/Iterations/message-content-model-v2/iteration-state.yaml`）：阶段一「工具结果解析器登记表」已实现并通过功能小检；存量迁移 `chat-message-content-blocks-v2` 已实现并在真实 SQLite 上验证；核心包非适配器部分的块模型切换已完成（适配器目录留 31 条类型错误待下一节点）。
- 已定的小决定：工具的取消分支落库只留 `TOOL_CANCELLED` 这个错误；`tool_result.result` 的类型同时容纳 `Result` 实例和读回的线上形态。

## assistant
- 核心包、桌面端、手机端的实现与测试修写都已提交；三端类型检查通过。
- 四名功能小检审查者都判「不通过」，查出两个回归：技能卡片跳转失效（`skill` 工具输入只剩名字，靠输入解析引用的路走不通，两端没去读结果里的域和名）、失败卡片短话变成「Tool failed: 某工具」（真实失败是包装错误，不能直接取消息）。
- 另有类型漏写、旧测试没跟上、迁移里一条重复语句。已重编排：先修核心包，两端跟随，再重跑验证与小检。
- 存量情况：核心包测试夹具早已失配（容器行 `agentRegistryManager` 没登记等），大量测试跑不起来，读取性能基线测试也在其中；不是这次改动造成的。

## assistant
- 第二轮小检查出两个严重问题并已修：老库升级会在启动事务里失败（迁移分批读取引用了列对齐之后才有的 `extra_json`，退回只取六个稳定列，并补了真实的老库升级回归）；普通 `Error` 作为失败原因落库后变成空对象，失败文本显示成 `[object Object]`（错误序列化时归一成 `{ name, message }`）。
- 展示入口 `ToolResultViews.from` 单独放到 `api/model/chat/presentation/tool-result-view.ts`：原来放在 `tool-summary-format.ts`，而手机端 WebView 复用那个文件，工具结果格式化的整条依赖被带进 WebView 包，构建门禁不过。顺带修正了 WebView 白名单里三条早已漂移的路径。
- 第三轮小检核心、迁移、手机三路都通过，状态 dev-ready。
- 验证口径：本次动过的 46 个核心测试文件里 13 个有红，其中 10 个在迭代前提交的临时工作树上红绿条数完全相同，另 3 个是同一夹具缺登记导致整文件取消——都是存量。
- 读取性能实测：5000 行 24.8MB，`MessageContentCodec.parse` 33.9ms，纯 `JSON.parse` 34.1ms。
- spec 已按实施中的偏差回写，末尾加了「实施记录」；RULE.md 加了「消息内容块模型 v2」一条。
- 留给负责人的判断：`normalizeWire` 没有循环引用保护、会丢掉 `Error` 子类的自有字段（如 `TdbcError` 的 `code`）；`Result.err` 里直接塞普通对象再夹 `Error` 的情况没有归一；`bodyText` 端点去留；RULE.md 里「消息正文存储」那一条出现了两次（第 34 行和第 131 行，这次两条后面都加了新条目）。

## user
CR 点评：`extra` 读取摊在 `fromRow` 里；`MessageContentCodec` 是对 JSON 工具的二次封装；用量用七行展开拼，应该用构造函数 / `fromRow`；`queryByParams` 的 `LongTaskHooks` 应换成 `InFlightRequest`。

## assistant
- 最终做法：`MessageUsage.fromRow(行)`、`ChatMessageData.fromRow(行)`、`MessageContent.parse`、`MessageExtra.fromJson`，都挂在类型自身上；两个编解码器文件删除。
- `queryByParams(params): InFlightRequest<ChatMessageData[]>`，基于 `AbortScopeFactory.create()`；分叉链去掉 `hooks`。
- 纠正一处误判：传取消钩子的调用方不止分叉一处，运行循环前奏读末条消息也传过，已接到新句柄上。

## user
`MessageContent.parse` 为什么还在？不是直接用 Json 替代吗？

## assistant
- 已删。读行处直接 `Json.parseText` 加 `Guards.isRecord` 判对象、判 `blocks` 是数组；用量统计处用 `Json.parseObject`。
- 坑：`Json.parseObject("{")` 报「形状不匹配」而不是解析失败，原因说不清，所以读行用 `parseText`。

## user
`ChatMessageData` 改成 class，`fromRow` 做静态方法，同时提供构造方法；`MessageUsage`、`MessageExtra` 同理。正文解析想一步取到 `blocks`；附件的 JSON 解析包太多层。

## assistant
- 三个模型改成只有公开字段的类；构造函数收字段对象，`MessageUsage` 用重载区分新建和读回。
- 坑：ES2022 类字段语义会让未赋值的可选字段带上 `undefined` 键，要用 `declare readonly`。
- 坑：测试里 `deepEqual` 比原型，类实例要先展开再比。

## user
收一大包字段的构造函数是假构造函数，改成 builder 模式（`ChatMessageData.builder().xxx().build()`），另外两个类也一样。

## assistant
- 三个模型都改成 `X.builder()` 链式设置器加 `build()`，构造函数只收 builder 实例。
- 事故：转换脚本先以写模式打开文件、再跑替换函数，断言失败把 `message.manager.ts` 清空了两次；两次都从提交恢复。教训：先算好内容再打开文件写。

## user（2026-12-24 附件读侧不再校验）

- 附件读侧和正文同样处理：`ChatMessageData.fromRow` 只做 `Json.parseArray`，坏的就报 `CHAT_MESSAGE_CORRUPT`，不再逐条降级。`MessageAttachmentSchema.parseJson` 删除；写侧追加时的 `messageAttachmentsSchema.parse` 不变。
- 存量清理挪到迁移 `chat-message-attachments-prune-v1`：不合规的附件逐条丢弃，坏 JSON 或丢空写回 NULL，合规行字节不变（幂等）。语句 `listAttachmentRows` 进 `chat-message.mapper.xml`。
- 前提核查：写侧一直在追加时校验；本机桌面库只有 18 条消息、没有带附件的行，验证不了老数据。
- 测试：`test/bootstrap/chat-message-attachments-prune-migration.test.ts`（真实 SQLite + bootstrap）；读行测试补两条附件用例。手机端 `T-CA8` 是改动前就红的存量项。

## user（2026-12-24 查询的中止标记收成布尔值）

- 负责人问 `AbortScopeFactory.create()` / `checkpoint` 为什么出现在查询里。`InFlightRequest` 只是接口（`result` + `abort()`），不记状态；「有没有被中止」得由查询内部自己记，原来用的是四百多行的 `AbortScope`。
- 改成方法内的一个布尔值：`abort()` 置真，仓储返回后和每片（50 行）之间各看一眼，命中返回 `new Cancelled("user-stop")`。参照 `model-fetch.manager.ts`（它把 abort 转手给下层请求）。
- 中断返回值从普通对象 `{ kind, reason }` 变成 `Cancelled` 类实例；测试断言改成先展开再比。

## user（2026-12-24 消息查询拿掉中止）

- 负责人判断：读路径优化后 5000 条只要几十毫秒，不需要终止；而且中止标记只在解析段看，最花时间的数据库读取本来也拦不住。决定整个拿掉。
- `MessageManager.queryByParams` 改回 `async ... Promise<Outcome<ChatMessageData[]>>`：读行、逐行 `fromRow`、返回。删掉 50 行分片、片间让步、`yieldFn` 取值、布尔中止标记；端口与六个结构等价切片同步改签名；核心约 18 处、手机 5 处、桌面 1 处调用点去掉 `.result`。
- 分叉、运行循环前奏、手机流式单元里「不是完成就返回」的分支保留：Outcome 还有 cancelled/replaced 两个分支，这些 `if` 兼着类型收窄，不能删。
- 测试：`message-query-in-flight.test.ts` 换成 `message-query.test.ts`（正常、仓储失败、坏行三条）；两处打桩改成直接返回 Outcome。
- 验证：三端类型检查 0 错误（手机剩的是测试与 web 图层的存量报错）；核心、手机、桌面各跑了一批相关测试，改动前后失败名单一致，均为存量。

## user（2026-12-24 查询返回 Result 而不是 Outcome）

- 负责人指出查询应该返回 Either。项目规矩（`outcome.ts` 文件头）：`Result` 给不会被打断的操作，`Outcome` 给既可能失败又可能被打断的操作。中止拿掉后 `Outcome` 多出的两个分支产生不了，属于遗留。
- `MessageManager.queryByParams` 与端口、六个结构等价切片、手机端 `SessionStreamMessageStore` / `MessagesServicePort` 统一改成 `Promise<Result<ChatMessageData[], AppError>>`。
- 调用点（核心 11 个文件约 15 处、手机 4 处、桌面 1 处）：`.kind === "failed"` 改 `!x.ok`，「不是完成」分支、为它服务的完成断言与注释一并删除；嵌套写法（会话复制、截断尾部）收成一个失败判断。`fork` 对外仍返回 `Outcome<Session>`（整条流程的结果），只把内部读消息那一步换成 `Result`。
- 验证：三端类型检查 0 错误（手机剩测试与 web 图层存量）；核心、手机、桌面相关测试改动前后失败名单一致；WebView 构建门禁、nm-style 通过。

## user（2026-12-24 分叉也不是控制流，回到 Result）

- 负责人指出：Outcome 是控制流（可能被打断的操作），Either 才是结果；分叉是有成功有失败的结果。核对属实——取消钩子拿掉后，分叉链上没有任何中止来源，`Outcome` 是遗留。
- `MessageForkOps.fork` 改成 `Result<Session, AppError>`；`ForkCopySeeder.seedMessages` 改成 `Result<void, AppError>`；`MessageRepository.insertBatch` 去掉 `LongTaskHooks` 与「事务内抛 AbortError 回滚再转中断分支」那套，返回 `Result<void, AppError>`（片间让步保留）。两个调用方（分叉、异步复制）本来就不传钩子。
- 基类删掉 `transactionalOutcome`，只留 `transactional`。底层 `Transactional.execute` 约定回调不抛、结果写成 Outcome（非完成整体回滚），那是基础设施控制提交回滚的机制，没动；基类把 Result 回调包给它、结果再转回 Result。
- 调用点：桌面 `Messages.fork` 处理器、手机 `MessagesServicePort` 与 `useChatTabMessageActions` 的分叉，去掉中断分支。
- 测试：`llm-result-extra`、`rollback-unified` 两处直接调批量插入/播种的断言改成 `.ok`。三端类型检查 0 错误，核心相关测试改动前后一致，WebView 门禁与 nm-style 通过。
- 教训：不要把遗留当成设计替它找理由；判断该用 Result 还是 Outcome 只看「有没有中止来源」。

## user（2026-12-24 事务执行器也回到 Result）

- 负责人看 `Transactional.execute` 的注释后指出：它当年选 Outcome 只是为了用返回值触发回滚，而 `Result` 一样能做到；使用方确实只有基类 `transactional` 一个（另有测试与备份管理器，后者只用 `.scoped`）。判断属实。
- `Transactional.execute` 改成收 `Result` 回调、返回 `Result`：回调返回成功才提交，返回失败时把错误包进回滚信号抛给驱动（驱动只认抛错回滚），catch 里沿 cause 链解出原样交还；回调里冒出的异常照旧收口成失败。基类 `transactional` 不再在两种结果类型之间来回翻译，回到几行。
- 架构守卫 `manager-transaction-form.test`（开事务只认这一个入口、回调不许 throw、不许另开 executeForResult）仍然成立，只更新了说明文字。
- 测试 `db-maintenance.test` 的 T-DM2 直接调执行器、回调返回旧形状，改成 `Result.ok` 并断言 `.ok === false`。
- 验证：核心包整包测试改动前后逐组通过/失败数相同、失败用例名单一条不差；三端类型检查 0 错误；nm-style 通过。

## user（2026-12-24 协议查询改 if、三家协议仓储内联单点方法）

- `LlmProtocolManager.fromModelId`：三元套三元改成两个 `if`，`saved` 改名 `model`。
- 三家协议仓储里只用一次的私有方法内联进 `chat`：`chatTextOnly` / `chatJson` / `chatStream`（三家）与 OpenAI 的 `chatHistoryToTextOnly`。现在 `chat` 先走公共前置（拼请求体、取地址与请求头），再分流式 / 非流式；OpenAI 的纯文本捷径在最前面。保留的 `chatResultFromRaw`、`withSystemMessage`、`buildBody`、`blocksToTextOnly`、`modelUrl` 都有两处以上调用。
- 验证：核心 typecheck 0 错误；适配器相关 44 个测试文件改动前后一致（269 通过 / 5 存量失败）；nm-style 通过。
- 顺带核对的事实：`append` 的 `providerId` 仍在用（随用量记账本行）；流式时先 `begin` 插行、结束时 `complete` 回写同一行，`append` 只在没有流式行时兜底。

## user（2026-12-24 记账与写消息拆开、删 assistantText、buildBody 继续内联）：

- `buildBody` 内联后只剩一处调用，应该接着内联；三家 `buildBody` / `buildRequestBody` / `modelUrl` 都内联进 `chat`。
- `append` 不该嵌「记用量账本」：两个功能应该拆开、解耦，让上层选择；`providerId` 是记账用的，应该跟着记账方法走。
- `assistantText` 没人读就删。

## assistant

- 新增 `MessageManager.recordUsage(messageId, providerId)`：给一条已落库的模型消息记账，消息上没有 token 真值时不记。`append` / `complete` 只写消息，不再碰账本；`MessageAppendOptions` / `MessageCompleteChanges` 去掉 `providerId`。
- 运行循环在消息落库（`complete` 或 `append`）之后自己调 `session.recordUsage(...)`。`AgentSession` 是三种会话的联合（落库、临时覆盖、纯内存），后两种补了同样签名、什么都不做的 `recordUsage`——联合类型的成员签名不一致时调用点会报「属性不存在」。
- 行为变化：账本行不再和消息同一个事务落库。进程若在两步之间退出，会留下一条有用量却没有账本行的消息。
- `LlmChatResult.assistantText` 删除（4 处写入、0 处读取）；测试里 13 条断言改成 `MessageBodyText.fromBlocks(result.blocks)`，夹具去掉该字段。
- 三家协议仓储：`buildBody`、`buildRequestBody`、`modelUrl` 内联进 `chat`，失败直接早返回；Gemini 地址的查询参数顺序保持原样。
- 教训：用正则批量改测试时，脚本吃掉了无关代码（`assert.equal(blocks.length, 1)` 变成 `assert.equal(1)`）。处理办法是 `git checkout HEAD -- test` 整目录恢复后重做。新脚本只处理含目标字段的行，先干跑、把每处改动前后打出来核对，再写入；报出的「处理数量」和事先数出来的行数对不上时必须停下来查。
- `nm-style branch` 的 `guard` 指「不带 else 的 if 体里只有 return / throw、其后同层代码更长」，改法是条件翻肯定、主体进 if、短返回放最后，和是否写成一行无关。`fromModelId` 按负责人要求不用三元。
- 验证：核心包整包测试改动前后五组逐组相同、失败名单零差异；三端类型检查 0 错误；`check:branch / tmp-rule / throw-audit / public-ownership / encoding` 全过。桌面端分叉处理器没有测试覆盖，只过了类型检查。

## user（2026-12-24 通用错误转换、账本独立管理器）：

- `toAppError` 这种「任意抛出值转 AppError」感觉通用的 error 包里应该有。
- 账本有自己的底表和仓储，理论上应该是独立 manager，不该混进消息管理器。

## assistant

- 通用入口原本没有：`AppError` 不带静态转换方法，同一段逻辑被原地抄在 9 个文件里。新增 `AppErrorOps.fromUnknown(error)` 并全部替换（17 处），`toAppError` 删除。
- 新增 `UsageRecordManager`（内部行 `usageRecordManager`），`record(messageId, providerId)`。上一轮放在 `MessageManager.recordUsage` 的做法撤回；消息管理器不再引用 `usageRecordRepository`。
- 运行循环经 `CoreContainer.get("usageRecordManager")` 取它（与 `DefaultAgentRunner` 其它单例依赖同一写法），只在 `persistMessages` 时记账。
- 测试夹具 `fresh-core` 把容器的行全部置空，所以运行循环测试走到新依赖时要 `registerInternalRow("usageRecordManager", ...)`。判断测试红是不是自己造成的，一律用「整包改动前后失败名单 diff」，架构守卫等存量红不要误判。
- 验证：核心包整包测试与基线逐组相同、失败名单零差异；三端类型检查 0 错误；各道门禁全过。

## user（2026-12-24 协议结果映射的两个方法长得差不多）：

- `LlmProtocolOutcomeMapper.fromClientResult` 和 `fromClientOutcome` 骨架一样，区别只有流式需要「被取消时交出半截结果」；确认可以收敛。

## assistant

- 两个方法收成 `fromClient<T, V>(request, onValue, onCancelled?)`。`onValue` 统一返回 `Result<T, AppError>`（非流式拿响应体、流式从解析器取结果），请求本身失败、转换失败都由映射器包成 Failed；`onCancelled` 只负责把半截结果交给调用方（发结束事件），「已取消」这个分支由映射器自己返回。
- 三家流式分支里各写一遍的「请求没发成就返回失败」随之删除；非流式 6 处的转换补 `Result.ok`。
- 验证：核心包整包测试与基线逐组相同、失败名单零差异；三端类型检查 0 错误；各道门禁全过。

## user（2026-12-24 `LlmProtocolOutcomeMapper.failed` 要不要内联）：

- 一个对象字面量包成方法，一行的代码收敛是过度抽象；「以后在途请求形状会变」这种理由没有真实场景。

## assistant

- 认同，内联。`failed<T>` 删除，5 处调用（OpenAI 3、Gemini 2）直接写 `{ result: Promise.resolve(new Failed(error)), abort: () => {} }`，泛型由外层函数返回类型推出。
- 教训：替一个抽象找理由时，只能拿已经存在的调用方数量和真实变更说事，不要编「以后可能会变」。
- 验证：核心包整包测试与基线逐组相同、失败名单零差异；各道门禁全过。

## user（2026-12-24 `DegradedToolCall` 是什么、内容块表达不了吗；`LlmChatResult` 用 class）：

- `DegradedToolCall` 是什么？`ContentBlock` 表达不了吗？
- `LlmChatResult` 用 class（builder 或构造方法）；`chatResult(finish)` 只有一个入参，用构造函数直接吃掉，这个转手方法删掉。

## assistant

- `DegradedToolCall` 是「模型发的工具调用参数不是合法 JSON」时的旁路清单：流式解析器照常造 `tool_use` 块但 `input={}`，另把原始参数记进 `LlmChatResult.degradedToolCalls`；运行循环按 id 对名单，不执行、直接合成失败的工具结果。
- 改成块上的字段：`ToolUseBlock.invalidArguments?: string`（解析不了时的原文；有它表示 `input` 是空占位、这次调用不执行）。删除 `DegradedToolCall`、`degradedToolCalls`、运行循环里按 id 对名单的映射表、三家流式解析器各自的清单。标记会随块落库，历史里不再出现「模型传了空参数」的假象。
- 顺带修的存量问题：非流式 OpenAI 遇到坏参数原来 `catch` 后悄悄当空参数，会真的拿着 `{}` 把工具执行一遍；现在同样在块上打标记。补了测试 `protocol-openai` O4c。
- `LlmChatResult`：接口 → class，构造函数直接收流式收尾结果（或同形状对象），`usage` / `extra` 没有就不建键；builder 写了又删（构造函数能直接收，builder 没有存在的地方）。`LlmProtocolOutcomeMapper.chatResult` 删除，映射器只剩 `fromClient`。测试里写对象字面量的地方不用改（只有公开字段的类在类型上接受字面量）。
- 验证：核心包整包测试与基线逐组相同、失败名单零差异；三端类型检查 0 错误；各道门禁全过。

## user（2026-12-25 LlmHttpClient 的命名、又一个 toXxxError、listModels 的强转）：

- `LlmHttpClient` 该不会该叫 clientBuilder？`const request = this.http.getJson(...)` 看着像直接拿到了结果。
- `toClientError` 和 `toAppError` 一样，能收敛，没必要单独搞。
- `listModels` 里 `raw as {...}` + `filter` + `map` + `m.id!` 太乱；`displayName` 在哪赋值的？用 if 改写。

## assistant

- `toClientError` 删除，4 处换成 `AppErrorOps.fromUnknown`。同一类转换今天第二次发现被原地抄——新写 catch 时直接用 `AppErrorOps.fromUnknown`。
- 三家 `listModels` 改成「先判断是不是对象、列表是不是数组，再逐个取」，不再强转、不再 `!`。`displayName` 只有 Anthropic（`display_name`）和 Gemini（`displayName`）会赋；OpenAI 的 `/models` 只返回 id，所以那边看不到。
- 命名：`getJson` 这类方法一调用就把请求发出去了，返回的是「在途请求」的句柄，不是 builder（没有构建步骤）。负责人觉得名字误导，待定改名方案。
- 验证：核心包整包测试与基线逐组相同（多出的 1 条通过是上一轮新增的 O4c）；类型检查与门禁通过。

## user（2026-12-25 OpenAI 纯文本捷径的多条件 if、非流式解析的强转）：

- 多条件 `if` 应该拆成多个 `if` 提前返回，没必要都塞进一个条件；非流式解析的强转也用 if 改写。

## assistant

- 捷径条件是「满足才走捷径、不满足往下走正常路」，不能在它里面提前返回，所以提成文件内判定函数 `isTextOnlyChat(req)`：逐条「不满足就返回 false」。多条件判定想拆成多个 if，用「返回布尔值的判定函数 + 逐条早返回」这个形状。
- 三家非流式解析的 `raw as {...}` 删除：各内容映射器新增 `responseToBlocks(raw, ...)`，先判断是不是对象、目标字段是不是数组，再交给原有的转换；形状不对按空回复。仓储里不再出现强转。
- `nm-style branch` 的 `ternary`：`if` 体和其后各只有一条 return 时要写成三元（二选一取值），Anthropic 的 `responseToBlocks` 照此写成三元。
- 验证：核心包整包测试与基线逐组相同、失败名单零差异；类型检查与各道门禁通过。

## user（2026-12-25 TextBlocks 用类；extra 映射用 builder；删 LlmTokenUsage 别名；继续内联单点方法）：

- `TextBlocks.of(text)` 改成类，用构造函数更清爽。
- `blocksToTextOnly` 与 `isTextOnlyChat` 适合抽成 text 使用的组件；OpenAI 纯文本捷径把历史拼成 `role: text` 很怪，OpenAI 协议没这玩意。
- `ThinkingBodyCodec.apply("openai", body, req.thinking)` 没看懂：是注入 thinking 吗？开关是假的吗？
- `choiceToBlocks`、`responseToBlocks` 一处使用，继续内联。
- `OpenaiExtraMapper` 那一坨（嵌套三元 + 先攒 tokens 对象）优化成 builder 或构造函数的方式。
- `UsageParser` 看着像通用方法（又是 path 又是 number），没看到业务逻辑。
- `export type LlmTokenUsage = MessageUsage` 重命名何意味？`MessageUsage` 不是有 builder 吗？

## assistant

- `TextBlocks` 改成类：`new TextBlocks(text)`，实例本身就是消息正文（`blocks` 里一个文本块）。全仓 77 个文件 426 处 `TextBlocks.of(` 机械替换（核心包源码、两端源码、三端测试）。
- `ThinkingBodyCodec.apply` 不是假开关：思考参数为空或协议对不上时直接返回，什么也不写；正常路径下由它把 `reasoning_effort` / `thinking` / `thinkingConfig` 写进请求体。纯文本捷径的前提就是思考参数为空，所以捷径里那一行是空转，已删。
- 内联：`OpenaiMapper.choiceToBlocks`（54 行）和 `responseToBlocks` 内联进仓储的 `chatResultFromRaw`；Anthropic、Gemini 的 `responseToBlocks` 各一处调用，内联进非流式分支的箭头函数。三家内容映射器里不再有「响应体 → 块」的单点方法。
- 三家 extra 映射：`fromResponse` 取值用 `Coerce.strictText` 代替嵌套三元；`build` 改成 `MessageExtra` 的 builder 链。`MessageExtraBuilder` 的设置器收 `null` / `undefined` 都当没给，新增 `stopSignal`（厂商原值查表归一）、`buildOptional`（一个字段都没有就返回 `undefined`）。归一表 `STOP_REASONS` 搬进模型文件，`component/llm/llm-extra.mapper.ts` 删除。`build` 保留：流式解析器也在调它。
- `LlmTokenUsage` 只是 `MessageUsage` 的别名，没有任何附加含义，删除；17 处直接用 `MessageUsage`，从类型自己的文件导入。发现一个存量问题：`MessageUsage` 类在 `internal/domain/model/message/`，而 api 层两处从 internal 导入它（兄弟模型都在 `api/model/message/`）。
- `UsageParser` 的「路径」是一张表：记的是每家把 prompt / completion / total / 缓存 token 放在响应的哪个位置（Claude 在 `usage`、Gemini 在 `usageMetadata`、OpenAI 在 `usage`，字段名各不相同），业务逻辑就是这张表加 Claude「total = prompt + completion」的特例。是否按协议拆成三个小函数待负责人定。
- 纯文本捷径（2026-05-29 随第一个 OpenAI 适配器引入）把整段历史压成一条 user 消息、每条前面加 `role: `，是 nm 自己发明的，不是 OpenAI 协议；正常路径本来就能把纯文本历史按角色正确发出去。另外读到：捷径里带历史时，当前这轮的用户输入会被历史拼出的文本覆盖掉。删不删待负责人定。
- 验证：核心包整包测试与基线逐组相同、失败名单零差异（抓到 5 条是直接调被内联方法的测试，已改成走仓储的 `chat` 入口）；桌面端 747 条、52 条失败与之前一致，其中动过的一个文件用提交版本对比确认是存量；手机端 3391 条里 373 条失败，报错带本次改动特征的 0 条，两个动过的测试文件对比提交版本没有新增失败；三端类型检查 0 错误，WebView 构建与各道门禁通过。
- 教训：改测试桩时协议层的 `fromClient` 等的是「在途结果（Outcome）包着一层 Result」，桩要给 `new Completed(Result.ok(...))`。

## user（2026-12-25 纯改名别名能否检测清理；删纯文本捷径；UsageParser 的三个方法没有业务；挪 MessageUsage）：

- `LlmTokenUsage` 这种「换名」能检测出来吗？是否都可以替换清理？
- 纯文本捷径删。
- `UsageParser.num / nonNegativeNum / readPath` 没有业务，就是纯数字转换和路径提取；parse 有业务，这仨没有。
- `MessageUsage` 类的文件要挪。

## assistant

- 纯改名别名可以检测：`export type X = Y;`（右边只是一个标识符）。扫描结果三端共 39 个：核心包 10 个（其中 `ChatLinkTarget = string` 是给基础类型起语义名，不算）、两端 29 个。没有动手清理，因为分三类，后两类要负责人定规则：
  1. 没有外部引用：`SessionRunStateTokenSource`、`VfsToolContext`、`WorkplaceEntryRuleTypes`（都只在自己的文件里用）。
  2. 单纯的旧名字或带后缀的名字：`EventBus = SimpleEventBus`、`LlmProtocol = LlmProtocolKind`、`PersistPromptBlock`、`WorkplaceListRow`、`TokenCounterKind = TokenizerFamily`；手机端 7 个 `X = XContract`，另有 `ContextMenuLayout`、`TranscriptRow` 等。
  3. 同一个形状在两层各起一个名：手机端端口文件里的 `XxxRepositoryPort = XxxService`（6 个）、桌面端 IPC 的 `XxxRequest / XxxResponse = 某个 Dto`（7 个）、`SessionKkvService = SessionKkvPort`、两端的 `AgentRunScope = AgentTurnScope`。清这类要先定保留哪一侧的名字。
- 纯文本捷径删除：`isTextOnlyChat`、`blocksToTextOnly` 和 `chat` 开头那段整体拿掉；不带历史时直接 `[{ role: "user", content: req.userContent }]`。带历史的纯文本请求从此按角色逐条发出。三条用例标题改准，补一条「纯文本历史按角色逐条发出」的用例。
- `UsageParser`：负责人说得对，`num` / `nonNegativeNum` 是通用数字转换的重复，`readPath` 是按路径取值，都没有业务；业务只在那张表里。处理：`Coerce` 新增 `strictNonNegativeNumber`（语义与原 `nonNegativeNum` 完全一致：只认非负有限数、不解析数字字符串、显式 0 保留），`num` / `nonNegativeNum` 删除，5 处调用改用 `Coerce`；`readPath` 留在表旁边（只被表用到）。`parse` 的返回值改成走 `MessageUsage` 的 builder；`MessageUsageBuilder` 的设置器改成收 `null` / `undefined` 都当没给。
- `MessageUsage` 搬家：`internal/domain/model/message/message-usage.ts` → `api/model/message/message-usage.ts`，16 处导入改路径，模型出口文件补 `export type { MessageUsage }`。api 层不再从 internal 导入它。
- 验证：核心包整包测试与基线逐组相同、失败名单零差异（抓到 9 条是严格比较用量对象的原型，改成先展开再比）；桌面端 747 / 52 与上一轮逐条一致；手机端 3391 / 373 与上一轮逐条一致（新增 0、消失 0）；三端类型检查 0 错误，WebView 构建与各道门禁通过。
- 仍然开放：`UsageParser.parse` 要不要按协议拆成三个函数（现在是「一张表 + 分发」）。
- 教训：让 Node 脚本读临时文件时用 `process.env.TEMP` 拼路径，不要写 `/tmp/...`（Node 会把它解析到当前盘的根目录）。
