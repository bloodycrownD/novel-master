import React from 'react';
import {Pressable, Text, View} from 'react-native';
import {StyleSheet} from 'react-native-unistyles';
import type {UsageStatsRequestRow} from '@novel-master/core/chat';
import {TokenFormat} from '@novel-master/core/common';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {styles as sharedStyles} from '@/components/usage-stats/styles';
import {coreT} from '@/i18n/core';
import {REQUESTS_PAGE_SIZE} from '@/lib/logic/usage-stats/format';

/**
 * 流水页签（screens/C-4 拆分自主文件）：请求级分页列表（时间倒序，
 * 按需加载），分页条复用 core 的 TokenFormat.pageWindow。dirty 标记由父层
 * 维护（筛选变化置位、加载完成/失败清除），本组件只消费布尔值。
 * exp/unistyles：颜色全部来自 unistyles 主题（ThemeProvider 喂值），布局样式
 * 仍复用 components/usage-stats/styles 的共享 RN StyleSheet（两种写法共存样本）。
 */
export function RequestsTab({
    reqRows,
    reqTotal,
    reqPage,
    reqLoading,
    reqDirty,
    onLoadRequests,
}: {
    reqRows: UsageStatsRequestRow[];
    reqTotal: number;
    reqPage: number;
    reqLoading: boolean;
    /** 父层 reqDirtyRef.current：仍为脏说明首页加载未完成，不展示「无请求记录」。 */
    reqDirty: boolean;
    onLoadRequests: (page: number) => Promise<void>;
}) {
    return (
        <SettingsCard title={coreT({key: "ui.stats.requests_title", params: {count: String(reqTotal)}})}>
            <View>
                {reqRows.map((row, index) => (
                    <View
                        // 与 desktop 口径一致：createdAtMs+index，防同毫秒同模型碰撞（MF-5）。
                        key={`${row.createdAtMs}-${index}`}
                        style={[sharedStyles.reqRow, styles.rowLine]}
                    >
                        <View style={sharedStyles.reqRowHead}>
                            <Text style={styles.rowTime}>{TokenFormat.requestTime(row.createdAtMs)}</Text>
                            <Text numberOfLines={1} style={styles.rowMeta}>
                                {coreT({key: "ui.stats.col_first_token"})} {TokenFormat.durationMs(row.firstTokenMs)} · {coreT({key: "ui.stats.col_total_time"})} {TokenFormat.durationMs(row.durationMs)}
                            </Text>
                        </View>
                        <Text numberOfLines={1} style={[sharedStyles.reqRowDetail, styles.rowDetail]}>
                            {row.modelName ?? coreT({key: "ui.stats.model_other"})} · {coreT({key: "ui.stats.input_label"})} {TokenFormat.count(row.promptTokens)} · {coreT({key: "ui.stats.output_label"})} {TokenFormat.count(row.completionTokens)} · {coreT({key: "ui.stats.col_cache_read"})}{' '}
                            {row.cacheReadTokens == null ? '—' : TokenFormat.count(row.cacheReadTokens)}
                        </Text>
                    </View>
                ))}
            </View>
            {reqTotal > 0 ? (
                <View style={sharedStyles.reqPager}>
                    <Pressable
                        testID="req-prev-page"
                        style={[sharedStyles.reqPagerBtn, styles.pagerButton]}
                        disabled={reqLoading || reqPage === 0}
                        onPress={() => onLoadRequests(reqPage - 1).catch(() => undefined)}
                    >
                        <Text style={styles.pagerLabel}>{coreT({key: "ui.stats.page_prev"})}</Text>
                    </Pressable>
                    {TokenFormat.pageWindow(reqPage + 1, Math.max(1, Math.ceil(reqTotal / REQUESTS_PAGE_SIZE))).map((item, index) =>
                        item === '…' ? (
                            <Text key={`gap-${index}`} style={[sharedStyles.reqPageGap, styles.pageGap]}>
                                …
                            </Text>
                        ) : (
                            <Pressable
                                key={`page-${item}`}
                                testID={`req-page-${item}`}
                                style={[sharedStyles.reqPageNum, styles.pageNum(item === reqPage + 1)]}
                                disabled={reqLoading}
                                onPress={() => onLoadRequests(item - 1).catch(() => undefined)}
                            >
                                <Text style={styles.pageNumLabel(item === reqPage + 1)}>
                                    {String(item)}
                                </Text>
                            </Pressable>
                        ),
                    )}
                    <Pressable
                        testID="req-next-page"
                        style={[sharedStyles.reqPagerBtn, styles.pagerButton]}
                        disabled={reqLoading || (reqPage + 1) * REQUESTS_PAGE_SIZE >= reqTotal}
                        onPress={() => onLoadRequests(reqPage + 1).catch(() => undefined)}
                    >
                        <Text style={styles.pagerLabel}>{coreT({key: "ui.stats.page_next"})}</Text>
                    </Pressable>
                </View>
            ) : null}
            {reqRows.length === 0 && !reqLoading && !reqDirty ? <Text style={[sharedStyles.reqRowDetail, styles.rowDetail]}>{coreT({key: "ui.stats.requests_empty"})}</Text> : null}
        </SettingsCard>
    );
}

const styles = StyleSheet.create(theme => ({
    rowLine: {borderBottomColor: theme.borderLight},
    rowTime: {color: theme.text},
    rowMeta: {color: theme.textSecondary, flexShrink: 1},
    rowDetail: {color: theme.textSecondary},
    pagerButton: {borderColor: theme.borderLight},
    pagerLabel: {color: theme.primary},
    pageGap: {color: theme.textTertiary},
    // 当前页码选中态：动态函数实参（行内逐条判断，不适合组件级 variants）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖
    // 追踪靠它），内联进渲染会失去主题响应。
    pageNum: (current: boolean) => ({backgroundColor: current ? theme.selection : undefined, borderColor: current ? theme.primary : theme.borderLight}),
    // nm-style: keep-local — 同上：unistyles 动态函数不能内联出样式表。
    pageNumLabel: (current: boolean) => ({color: current ? theme.primary : theme.textSecondary, fontWeight: current ? '600' : '400'}),
}));
