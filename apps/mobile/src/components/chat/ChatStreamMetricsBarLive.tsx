/**
 * Isolated metrics bar — 250ms tick re-renders only this subtree, not ChatConversationPanel.
 *
 * Step 6 起数据源换 SessionStreamUnitManager 投影（stream-metrics-store 退役
 * 方向）：只读单元快照，无单元（重启后/宽限销毁/LRU 淘汰）不显示指标条：
 * - 活跃（starting|running）走连续历时（自 startedAtMs 起算）；
 * - 终态（finished|failed）走冻结现场（宽限期内可见）。
 * manager.subscribe 驱动收尾/切会话/新单元的即时刷新；活跃期间另有
 * 250ms tick 刷新 live 计时。
 *
 * stream-metrics-tokens：速率读数统一走 manager.rateTokensPerSecond——活跃
 * 单元给实时滑窗值（暂停期随 nowMs 衰减），终态单元给收尾冻结的末值，
 * 无样本即 null、文案省略速率段。采样序列由单元维护（见 session-stream-unit
 * 的 rateSampler），本组件只读不采样；末速不持久化，重启后重新积累。
 */
import React, {useEffect, useState} from 'react';
import {type AgentStreamMetricsView, AgentStreamMetrics} from '@/lib/hooks/chat/useAgentStreamMetrics';
import {Container} from '@/lib/container';
import type {SessionStreamUnitView} from '@/lib/service/chat';
import {StreamUnitStatus} from '@/lib/logic/chat/stream-unit-status';
import {MetricDetailSheet} from '@/components/usage-stats/MetricDetailSheet';
import {ChatStreamMetricsBar} from './ChatStreamMetricsBar';

type Props = {
    readonly agentRunning: boolean;
    /** 指标归属会话：切会话只换数据源，不重置（单元快照按会话归属）。 */
    readonly sessionId: string | undefined;
};

/**
 * 终态单元快照是否具备可显示的指标（本组件终态分支的可见性判据）。
 *
 * 判据 = 终态 + 全零守卫：受理即置起点后、starting 阶段被杀的 settled
 * 单元带短历时（字数为零）——「已停止 · 数百 ms」比静默消失更可感知，
 * 属预期口径；起点与累计指标皆无的极老形态才不显示空条。
 *
 */
// 偏离登记：文件名 ChatStreamMetricsBarLive 与组件同名，tsx helper namespace 不得撞组件名，
// 按内容主体（settled 指标可见性）起名 SettledMetrics，成员剥词尾主体词。
export const SettledMetrics = {
    hasVisible(view: SessionStreamUnitView): boolean {
        return StreamUnitStatus.isSettled(view.status) && (view.startedAtMs > 0 || view.metrics.textChars > 0 || view.metrics.thinkingChars > 0 || view.metrics.completionTokens > 0);
    },
} as const;

export function ChatStreamMetricsBarLive({agentRunning, sessionId}: Props) {
    const manager = Container.get('chatMessages').streamUnits();
    const [, setTick] = useState(0);
    // metric-detail-sheet：详情 sheet 独立 state（不进 metrics 快照——
    // 250ms tick 只重渲本子树的计时读数，弹窗状态不随 tick 抖动；打开时
    // 由 MetricDetailSheet 按 sessionId 自取，本层零取数）。
    const [detailOpen, setDetailOpen] = useState(false);

    // 活跃期间 250ms tick 刷新 live 计时；空闲时靠 manager 订阅触发
    // （收尾、切会话换源、新单元均经 notifyChanged）。
    useEffect(() => {
        if (!agentRunning) {
            return undefined;
        }
        const id = setInterval(() => {
            setTick(t => t + 1);
        }, 250);
        return () => clearInterval(id);
    }, [agentRunning]);

    useEffect(() => {
        const sync = () => setTick(t => t + 1);
        return manager.subscribe(sync);
    }, [manager]);

    let metrics: AgentStreamMetricsView | null = null;
    if (sessionId != null) {
        const view = manager.snapshot(sessionId);
        if (view != null && SettledMetrics.hasVisible(view)) {
            // 终态快照即冻结指标。事件收尾的单元 elapsedMs 已冻结；全零守卫
            // 兜底（起点与字数皆无的空行）。
            // 受理即置起点后，starting 阶段被杀的单元带短历时（字数为零）
            // 仍可显示。
            let elapsedMs: number;
            if (view.elapsedMs != null) {
                elapsedMs = view.elapsedMs;
            } else if (view.startedAtMs > 0) {
                elapsedMs = Math.max(0, (view.settledAtMs ?? Date.now()) - view.startedAtMs);
            } else {
                elapsedMs = 0;
            }
            // 冻结态：token 计数照显 + 收尾冻结的末值速率（无样本则省略速率段）。
            const frozenSample = {elapsedMs, completionTokens: view.metrics.completionTokens, tokenSource: view.metrics.tokenSource};
            metrics = AgentStreamMetrics.toView(false, frozenSample, manager.rateTokensPerSecond(sessionId, Date.now()));
        } else if (agentRunning && view != null && view.startedAtMs > 0) {
            // starting 阶段起点已随 begin() 置位（用户请求时刻），指标条自受理
            // 即显示（计时在走、token 为零的「准备中」形态），不等 RUN_STARTED。
            const elapsedMs = Math.max(0, Date.now() - view.startedAtMs);
            const startingSample = {elapsedMs, completionTokens: view.metrics.completionTokens, tokenSource: view.metrics.tokenSource};
            metrics = AgentStreamMetrics.toView(true, startingSample, manager.rateTokensPerSecond(sessionId, Date.now()));
        }
    }

    if (metrics == null) {
        return null;
    }

    return (
        <>
            <ChatStreamMetricsBar metrics={metrics} onPress={() => setDetailOpen(true)} />
            {sessionId != null ? <MetricDetailSheet visible={detailOpen} sessionId={sessionId} onClose={() => setDetailOpen(false)} /> : null}
        </>
    );
}
