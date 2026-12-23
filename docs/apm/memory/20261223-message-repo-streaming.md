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
