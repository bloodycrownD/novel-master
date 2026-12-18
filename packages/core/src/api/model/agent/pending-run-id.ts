/**
 * 「已受理、RUN_STARTED 还没到」的占位 runId（r3-run-1 步骤 4）。
 *
 * core 前奏期（backfill / 校验 / 名单 / 技能装配，秒级窗口）不发 RUN_STARTED，
 * 只在收尾时补一条 `runId: ''` 的 FINISHED/FAILED。renderer 这边 beginUiRun
 * 之后 activeRunId 一直是 null，于是那条空串终态会被
 * {@link AgentRunLifecyclePolicy.shouldAccept} 以「activeRunId 为空」拒掉 → uiRunning 永久
 * true、abort 冻结永久挂起。beginUiRun 同步把 ref 置成这个哨兵值，就为放行
 * 这一种形态。
 *
 * 用哨兵字符串而不是「放行所有空串」：空串终态只有在「本会话当前 run 仍在
 * 受理中」时才可信，哨兵值让这个前提变得可判（activeRunId === PENDING_RUN_ID
 * 蕴含「刚 begin、还没等到 RUN_STARTED」）。真正的 RUN_STARTED 到达后
 * onRunStarted 立即用真实 runId 覆盖它。
 */
export const PENDING_RUN_ID = "__pending__" as const;
