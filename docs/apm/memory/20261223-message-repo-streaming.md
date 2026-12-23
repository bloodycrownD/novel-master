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
