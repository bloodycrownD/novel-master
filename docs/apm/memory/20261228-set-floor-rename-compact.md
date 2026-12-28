---
date: 2026-12-28 13:30
title: 置位改名压缩并搬进 CompactionOps，隐藏切换收成一条 SQL
keywords: 置位, set floor, compactAtMessage, Result.ensure, CompactionOps, updateHiddenByAnchorSeq, 单条 SQL
abstract: 负责人点评 setMessageFloor：名字改成压缩（compactAtMessage）、挪进压缩执行器 CompactionOps、锚点校验写成连续的 Result.ensure、隐藏切换由「查尾条 + 两次区间更新」收成一条 SQL；返回值随之收成改动行数，SetMessageFloorResult 删除。
---

user:
接着上一会话看 `MessageManager.setMessageFloor`：改名 compact 吧，叫置位不如叫压缩；同时挪到 compact 对应的 manager。锚点那段读路校验能用 `Result.ensure` 写吗（支持连续 ensure 吗）？`updateHiddenRange` 感觉可以支持一个重载，from 可省略、默认从头。最后那段查两次再 hide 两次，一条 SQL 就能完成。

assistant:
四点都处理了（「ensure 的风格」第一轮被我误解成抽一个私有方法，被纠正后改回 `Result.ensure` 链）：

- 链路整体改名：`setMessageFloorAtMessage` / `setMessageFloor` → `compactAtMessage`（服务端口、门面、手机端调用点与白名单、测试同步）。
- 方法从 `MessageManager` 搬进 `compaction-conditions/run-compaction.manager.ts` 的 `CompactionOps`，和按深度压缩的 `run` 住在一起。
- 锚点校验写成连续的 `Result.ensure`：先保证消息存在且属于本会话（否则 `CHAT_NOT_FOUND`），再保证角色是 user（否则 `CHAT_INVALID_ARGUMENT`）。
- 仓储新增 `updateHiddenByAnchorSeq(sessionId, seq)`：`SET hidden = CASE WHEN seq < 锚点 THEN 1 ELSE 0 END WHERE hidden != 目标值`，一条语句完成隐藏前缀 + 显示后缀，也不再需要事务和「取尾条最大序号」那次查询。
- 一条 SQL 只返回改动行数，分不出隐藏几条、显示几条；手机端本来只关心两者之和，所以返回值收成 `Result<number>`，`SetMessageFloorResult` 和 `api/model/message/message-floor.ts` 一起删除。

`updateHiddenRange` 的「from 可省略」重载没加：改成一条 SQL 之后，置位不再调用它，生产里也没有从第 1 条开始的调用方，加了就是一个没有消费者的重载。负责人要是仍想要，随时可以补。

验证：9 个 workspace 类型检查通过；核心包 transcript-effects（12）、fork-copy-guard、run-compaction、constructor-form、message-visibility 测试全绿；手机端三个相关 jest 套件 395 条全绿。`test/registry/core-rows.test.ts` 在改动前的 HEAD 上就是红的（TDBC driver not registered），与本次无关。

没动的部分：手机端界面层的 `handleSetFloorFromMessage` / `runSetFloor` / `set_floor_*` 文案键、`MessageTranscriptEffectsService` 这个服务名（现在只剩一个单行转调方法），以及文档里作为产品术语的「置位」。
