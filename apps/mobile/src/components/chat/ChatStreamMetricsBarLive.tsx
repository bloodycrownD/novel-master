/**
 * Isolated metrics bar — 250ms tick re-renders only this subtree, not ChatConversationPanel.
 *
 * Step 6 起数据源换 SessionStreamUnitManager 投影（stream-metrics-store 退役
 * 方向），双源为「单元快照优先 / settled 投影兜底」：
 * - 有单元快照：活跃（starting|running）走连续历时（自 startedAtMs 起算）；
 *   终态（interrupted|finished|failed）走冻结现场——重启水合的 interrupted
 *   单元常驻但不写 settled 行，快照是其唯一可显示源（杀进程重进指标恢复）；
 * - 无单元（宽限销毁/LRU 淘汰/水合前）：manager 级 settled 投影
 *   （「上次生成」冻结快照，跨重启由持久层 settled 行回填）。
 * manager.subscribe 驱动收尾/切会话/水合回填的即时刷新；活跃期间另有
 * 250ms tick 刷新 live 计时。
 *
 * stream-metrics-tokens：速率读数统一走 manager.rateTokensPerSecond——活跃
 * 单元给实时滑窗值（暂停期随 nowMs 衰减），终态单元给收尾冻结的末值
 * （stream-metrics-tokens-final-rate：末值落 session KKV，重启水合后由
 * settled 投影带回），无样本即 null、文案省略速率段。采样序列由单元维护
 * （见 session-stream-unit 的 rateSampler），本组件只读不采样。
 */
import React, {useEffect, useState} from 'react';
import {type AgentStreamMetricsView, AgentStreamMetrics} from '@/lib/hooks/chat/useAgentStreamMetrics';
import {MessagesService} from '@/lib/service/chat/impl/messages.service';
import type {SessionStreamUnitView} from '@/lib/service/chat/port/session-stream-unit-manager.port';
import {SessionStreamUnit} from '@/lib/service/chat/impl/session-stream-unit';
import {timingLog} from '@/lib/utils/run-timing';
import {MetricDetailSheet} from '@/components/usage-stats/MetricDetailSheet';
import {ChatStreamMetricsBar} from './ChatStreamMetricsBar';

type Props = {
    readonly agentRunning: boolean;
    /** 指标归属会话：切会话只换数据源，不重置（单元/ settled 投影按会话归属）。 */
    readonly sessionId: string | undefined;
    /**
   * 「上下文占用」行现成读数（metric-detail-sheet）：主屏传
   * agentMeta.tokenLabel（与 chip 同源）；子会话屏无 meta chip，不传出「—」。
   */
    readonly contextTokenLabel?: string;
};

/**
 * 终态单元快照是否具备可显示的指标（本组件终态分支的可见性判据）。
 *
 * 判据 = 终态 + 全零守卫：受理即置起点后、starting 阶段被杀的 settled
 * 单元带短历时（字数为零）——「已中断 · 数百 ms」比静默消失更可感知，
 * 属预期口径；起点与累计指标皆无的极老形态才不显示空条。
 *
 * 导出给子会话屏复用：屏级「已中断」横幅只在指标条不可见时渲染，避免
 * 同一中断态出现两次标识（cr-fix-spec mobile-metrics/C-4）。
 */
// 偏离登记：文件名 ChatStreamMetricsBarLive 与组件同名，tsx helper namespace 不得撞组件名，
// 按内容主体（settled 指标可见性）起名 SettledMetrics，成员剥词尾主体词。
export namespace SettledMetrics {
    export function hasVisible(view: SessionStreamUnitView): boolean {
        return SessionStreamUnit.isSettled(view.status) && (view.startedAtMs > 0 || view.metrics.textChars > 0 || view.metrics.thinkingChars > 0 || view.metrics.completionTokens > 0);
    }
}

export function ChatStreamMetricsBarLive({agentRunning, sessionId, contextTokenLabel}: Props) {
    const manager = MessagesService.streamUnits();
    const [, setTick] = useState(0);
    // metric-detail-sheet：详情 sheet 独立 state（不进 metrics 快照——
    // 250ms tick 只重渲本子树的计时读数，弹窗状态不随 tick 抖动；打开时
    // 由 MetricDetailSheet 按 sessionId 自取，本层零取数）。
    const [detailOpen, setDetailOpen] = useState(false);

    // 活跃期间 250ms tick 刷新 live 计时；空闲时靠 manager 订阅触发
    // （收尾写 settled 投影、切会话换源、水合回填均经 notifyChanged）。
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

    // 首帧延迟打点：agentRunning 翻真后的首次渲染时刻（React 实际画出来的时机）
    useEffect(() => {
        if (agentRunning) {
            timingLog('metrics bar rendered');
        }
    }, [agentRunning]);

    let metrics: AgentStreamMetricsView | null = null;
    /** 中断现场的正面标识（Step 7）：仅水合出的 interrupted 单元冻结指标携带。 */
    let interrupted = false;
    if (sessionId != null) {
        const view = manager.snapshot(sessionId);
        if (view != null && SettledMetrics.hasVisible(view)) {
            // 终态快照即冻结指标。事件收尾的单元 elapsedMs 已冻结；水合
            // interrupted 单元 elapsedMs 为 null，以 settledAtMs-startedAtMs
            // 近似冻结历时；全零守卫兜底极老形态（起点与字数皆无的空行）。
            // 受理即置起点后，starting 阶段被杀的水合单元带短历时（字数为零）
            // ——「已中断 · 数百 ms」比静默消失更可感知，属预期口径。
            interrupted = view.status === 'interrupted';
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
    if (metrics == null && sessionId != null) {
        const lastRun = manager.getSettledProjection(sessionId);
        if (lastRun != null) {
            const settledSample = {elapsedMs: lastRun.elapsedMs, completionTokens: lastRun.metrics.completionTokens, tokenSource: lastRun.metrics.tokenSource};
            metrics = AgentStreamMetrics.toView(false, settledSample, lastRun.rateTokensPerSecond);
        }
    }

    if (metrics == null) {
        return null;
    }

    return (
        <>
            <ChatStreamMetricsBar metrics={metrics} interrupted={interrupted} onPress={() => setDetailOpen(true)} />
            {sessionId != null ? <MetricDetailSheet visible={detailOpen} sessionId={sessionId} contextTokenLabel={contextTokenLabel} onClose={() => setDetailOpen(false)} /> : null}
        </>
    );
}
