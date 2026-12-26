/**
 * 指标条用量详情底部 sheet（metric-detail-sheet Step 4，T-MD5）。
 *
 * 打开时经 Container.get('usageStats').service.getSessionUsageDetail(sessionId) 自取会话
 * 维度详情（弹窗状态自持于 Live 层独立 state，不进 250ms tick 的 metrics
 * 快照）；「上下文占用」行渲染详情 DTO 的 contextUsage（T-MS1：读数与档位
 * 标签同源自取，主屏 / 子会话屏都能显示占用），标签两档经 TokenFormat
 * 的 sourceBadge + contextUsageLabel 统一给出（服务商 = / 启发式 ≈）。
 * 命中率复用数据统计页 format.ts 的 hitRate/formatHitRate（公式单源）。
 */
import React, {useEffect, useState} from 'react';
import {ScrollView, Text, View} from 'react-native';
import type {SessionUsageDetail} from '@novel-master/core/service/chat';
import {TokenFormat} from '@novel-master/core/common';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {coreT} from '@/lib/utils/i18n/core';
import {metricDetailSheetStyles} from '@/styles/components/usage-stats/metric-detail-sheet.styles';
import {UsageStats} from '../../lib/logic/usage-stats/format';
import {Container} from '@/lib/container';

type Props = {
    visible: boolean;
    /** 指标归属会话：数据按会话自身统计（子会话屏传子会话 id）。 */
    sessionId: string;
    onClose: () => void;
};

export function MetricDetailSheet({visible, sessionId, onClose}: Props) {
    const [detail, setDetail] = useState<SessionUsageDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    // visible 翻真时自取一次（弹窗打开的非热路径）；切会话/重开重新拉。
    // 依赖只挂 [visible, sessionId]：服务在 effect 体内经注册表现取（retry 换代后拿到的是新代），
    // 不把服务引用放进依赖——避免依赖变化引发重复取数循环。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (!visible) {
            return undefined;
        }
        let cancelled = false;
        setLoading(true);
        setError(null);
        const detailPromise = Container.get('usageStats').service.getSessionUsageDetail(sessionId);
        detailPromise
            .then(result => {
                if (!cancelled) {
                    // 已知失败走 Result 收口（错误通道迁移四期）；未知异常仍走异常通道。
                    if (result.ok) {
                        setError(null);
                    } else if (result.error instanceof Error) {
                        setError(result.error.message);
                    } else {
                        setError(String(result.error));
                    }
                    setDetail(result.ok ? result.value : null);
                    setLoading(false);
                }
            })
            .catch((err: unknown) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : String(err));
                    setLoading(false);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [visible, sessionId]);

    const last = detail?.last ?? null;
    let lastBilledInput = 0;
    if (last != null) {
        // 单行计费口径（与 core BILLED_INPUT_SUM_SQL 的单行版一致）。
        const hasCacheColumns = last.cacheReadTokens != null || last.cacheCreationTokens != null;
        // anthropic 的 input_tokens 不含 cache，须加回 cache 双列；其余协议
        // prompt 已含 cached（与统计页口径一致，公式单源随 tl 后续抽 core）。
        lastBilledInput = hasCacheColumns && last.provider === 'anthropic' ? last.promptTokens + (last.cacheReadTokens ?? 0) + (last.cacheCreationTokens ?? 0) : last.promptTokens;
    }
    // 「上下文占用」行读数：详情 DTO 的 contextUsage（与 chip 同源两档标签）。
    const usage = detail?.contextUsage;
    let contextLabel = '—';
    if (usage != null) {
        contextLabel = TokenFormat.contextUsageLabel(usage.tokenCount, usage.contextWindow ?? undefined, TokenFormat.sourceBadge(usage.source));
    }

    // 加载中提示；失败态红字错误；就绪后渲染明细
    let bodyNode: React.ReactNode;
    if (loading) {
        bodyNode = (
            <Text testID="metric-detail-sheet-loading" style={metricDetailSheetStyles.hint('muted')}>
                {coreT({key: "ui.common.loading"})}
            </Text>
        );
    } else if (error != null) {
        bodyNode = (
            <Text testID="metric-detail-sheet-error" style={metricDetailSheetStyles.hint('danger')}>
                {error}
            </Text>
        );
    } else {
        bodyNode = (
            <ScrollView testID="metric-detail-sheet-content" style={metricDetailSheetStyles.body} showsVerticalScrollIndicator={false}>
                    <SectionLabel text={coreT({key: "ui.stats.recent_requests"})} />
                    {last == null ? (
                        <Text style={metricDetailSheetStyles.emptyRow}>{coreT({key: "ui.stats.recent_empty"})}</Text>
                    ) : (
                        <>
                            <Row label={coreT({key: "ui.common.model"})} value={last.modelName ?? '—'} />
                            <Row label={coreT({key: "ui.stats.input_label"})} value={TokenFormat.count(last.promptTokens)} />
                            <Row label={coreT({key: "ui.stats.output_label"})} value={TokenFormat.count(last.completionTokens)} />
                            <Row label={coreT({key: "ui.stats.cache_read"})} value={last.cacheReadTokens == null ? '—' : TokenFormat.count(last.cacheReadTokens)} />
                            <Row label={coreT({key: "ui.stats.cache_write"})} value={last.cacheCreationTokens == null ? '—' : TokenFormat.count(last.cacheCreationTokens)} />
                            <Row label={coreT({key: "ui.stats.cache_hit_rate"})} value={last.cacheReadTokens == null ? '—' : UsageStats.formatHitRate(UsageStats.hitRate(last.cacheReadTokens, lastBilledInput))} />
                        </>
                    )}
                    <SectionLabel text={coreT({key: "ui.stats.session_total"})} />
                    <Row label={coreT({key: "ui.stats.visible_messages"})} value={String(detail?.visibleMessageCount ?? 0)} />
                    <Row label={coreT({key: "ui.stats.tool_calls"})} value={String(detail?.toolUseCount ?? 0)} />
                    <Row label={coreT({key: "ui.session.context_usage"})} value={contextLabel} />
                </ScrollView>
        );
    }

    return (
        <ModalShell visible={visible} onClose={onClose} variant="bottom" backdropOpacity={0.55} keyboardAvoid={{kind: 'none'}} panelStyle={metricDetailSheetStyles.sheet}>
            <Text style={metricDetailSheetStyles.heading}>{coreT({key: "ui.stats.detail_title"})}</Text>
            {bodyNode}
        </ModalShell>
    );
}

function SectionLabel({text}: {text: string}) {
    return (
        <Text style={metricDetailSheetStyles.sectionLabel}>
            {text}
        </Text>
    );
}

function Row({label, value}: {label: string; value: string}) {
    return (
        <View style={metricDetailSheetStyles.row}>
            <Text style={metricDetailSheetStyles.rowLabel}>{label}</Text>
            <Text style={metricDetailSheetStyles.rowValue}>{value}</Text>
        </View>
    );
}

