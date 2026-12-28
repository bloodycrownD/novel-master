---
date: 2026-12-28 15:10
title: 移除 CoordinatedWrite，append+capture 改直写
keywords: CoordinatedWrite, coordinated write, 协调写, 补偿回滚, INFRA_ROLLBACK_DEGRADED, run-agent-turn, baseline checkpoint
abstract: 负责人问 coordinated-write.manager 是干什么的、能不能移除；确认生产里只剩 run-agent-turn 的 append+capture 一个调用方后，改成直写（快照失败就删刚追加的消息），类、归集器、错误码 110006 与文案一并删除。
---

user:
`coordinated-write.manager.ts` 是干啥的？有什么用？能移除吗？`run-agent-turn.service.ts` 可以改造下不用这个吧？→ 搞。

assistant:
它是「没有真事务时的补偿式回滚协调器」：按顺序注册 execute + rollback，失败时逆序回滚。置位改成一条 SQL 后，生产里只剩 run-agent-turn 的两步链在用：追加 user 消息（补偿是删消息）、拍 baseline 快照（补偿是空操作），实际语义只有「快照失败就删掉刚追加的消息」。

改造：`run-agent-turn.service.ts` 直写——append 失败走 `finishTurnFailure`；capture 的 Err 与抛错统一成 Result（抛错转 `INFRA_UNEXPECTED_ERROR`，cause 透传），失败即 `messages.delete`，删失败只 `log.warn`、仍上报原始失败。按负责人同意的方案不再保留 `INFRA_ROLLBACK_DEGRADED`。

连带删除：`coordinated-write.manager.ts`、`coordinated-rollback-outcome.classifier.ts`、`test/service/coordinated-write.test.ts`、登记表 `coordinatedWrite` 行、错误码 `INFRA_ROLLBACK_DEGRADED`(110006) 与 `error.yaml` 条目（catalog 重新生成）、`dup-signatures-baseline.json` 对应行；四处测试注释改措辞。`test/helpers/failure-injection.ts` 仍有两处消费，保留。

验证：9 个 workspace 类型检查通过；run-agent-turn 测试里 T-DS3a / T-DS3b / T-SC1 全绿。该文件另有 5 条 AGENT_MESSAGE_EMPTY 用例、`run-agent-turn-abort-registry.test.ts` 15 条（duplicate agent name）、`core-rows.test.ts` 在改动前的 HEAD 上就是红的。`scripts/check-dangling-keys.mjs` 读的是已不存在的旧路径，本身就是坏的。

遗留：`session-run-state` 两个 port 注释里还提到「不做 CoordinatedWrite」，仍成立，没改。
