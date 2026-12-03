/**
 * 会话列表面板：批量条 + FlatList + 会话行。运行态（生成中 / 已中断）由
 * useSessionList 经 activity 订阅维护后以 props 传入，本组件不取 runtime。
 */
import React, {useCallback} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {MainTabBarMetrics} from '@/ui/main-tab-bar-metrics';
import type {ChatSession} from '@novel-master/core/chat';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {SessionBadge} from '@/lib/service/chat/types';
import {SessionRow} from '@/lib/components/chat/SessionRow';

type Props = {
    /** false 时整面板隐藏（保留列表状态，面板切换不丢滚动与选择）。 */
    visible: boolean;
    sessions: ChatSession[];
    currentSessionId: string | undefined;
    activeIds: ReadonlySet<string>;
    interruptedIds: ReadonlySet<string>;
    batchActive: boolean;
    selectedCount: number;
    isSelected: (id: string) => boolean;
    onToggleSelect: (id: string) => void;
    onEnterBatch: () => void;
    menuSessionId: string | undefined;
    onOpenMenu: (sessionId: string) => void;
    onMenuDismiss: () => void;
    onOpenConversation: (session: ChatSession) => void;
    onRenameRequest: (sessionId: string) => void;
    onCopySession: (sessionId: string) => void;
    onDeleteRequest: (sessionId: string) => void;
    onStopSession: (sessionId: string) => void;
};

export const SessionListPanel = React.memo(function Panel({
    visible,
    sessions,
    currentSessionId,
    activeIds,
    interruptedIds,
    batchActive,
    selectedCount,
    isSelected,
    onToggleSelect,
    onEnterBatch,
    menuSessionId,
    onOpenMenu,
    onMenuDismiss,
    onOpenConversation,
    onRenameRequest,
    onCopySession,
    onDeleteRequest,
    onStopSession,
}: Props) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();

    const renderItem = useCallback(
        ({item}: {item: ChatSession}) => {
            const isCurrent = item.id === currentSessionId;
            // 徽标判据（GWT-7 回归口径）：「生成中」只看运行管理器的活跃集合，
            // 不看 isCurrent——挂在 isCurrent 上会把「当前会话」误读成运行态，
            // run 收尾后徽标残留（2026-09-30 真机实录）；挂在活跃集合上，收尾即隐、
            // 重启不凭空出现、真在跑照常显示。「已中断」看水合回填的中断集合，
            // 且进行中时不叠显示。
            const isRunning = activeIds.has(item.id);
            const isInterrupted = !isRunning && interruptedIds.has(item.id);
            const badges: SessionBadge[] = [];
            if (item.copyStatus === 'copying') {
                badges.push({key: 'copying', label: coreT({key: 'ui.chat.session_copying'}), tone: 'neutral', variant: 'soft'});
            }
            if (item.copyStatus === 'failed') {
                badges.push({key: 'failed', label: coreT({key: 'ui.chat.session_copy_failed'}), tone: 'error', variant: 'soft'});
            }
            if (isRunning) {
                badges.push({key: 'running', label: coreT({key: 'label.stream_metrics.running'}), tone: 'primary', variant: 'soft'});
            }
            if (isInterrupted) {
                badges.push({key: 'interrupted', label: coreT({key: 'ui.transcript.tool_status.interrupted'}), tone: 'warning', variant: 'soft'});
            }
            // 「当前」位置徽标与运行态正交，由 SessionRow 按 isCurrent 出。
            // 「 · 活跃中」meta 的唯一判据同样是 isRunning（见上）。
            // 副标题是完整的本地日期时间 yyyy-MM-dd HH:mm。
            const d = new Date(item.updatedAtMs);
            const pad2 = (n: number) => String(n).padStart(2, '0');
            const stamp = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
            const meta = stamp + (isRunning ? coreT({key: 'ui.chat.active_suffix'}) : '');
            return (
                <SessionRow
                    session={item}
                    meta={meta}
                    isCurrent={isCurrent}
                    batchActive={batchActive}
                    selected={isSelected(item.id)}
                    badges={badges}
                    onPress={() => {
                        if (batchActive) {
                            onToggleSelect(item.id);
                        } else {
                            onOpenConversation(item);
                        }
                    }}
                    onLongPress={() => {
                        if (batchActive) {
                            return;
                        }
                        onEnterBatch();
                        onToggleSelect(item.id);
                    }}
                    menuVisible={menuSessionId === item.id}
                    menuRunning={isRunning}
                    menuCopyBlocked={item.copyStatus != null}
                    onMenu={() => onOpenMenu(item.id)}
                    onMenuDismiss={onMenuDismiss}
                    onMenuSelect={action => {
                        onMenuDismiss();
                        if (action === 'stop') {
                            onStopSession(item.id);
                        } else if (action === 'rename') {
                            onRenameRequest(item.id);
                        } else if (action === 'copy') {
                            onCopySession(item.id);
                        } else {
                            onDeleteRequest(item.id);
                        }
                    }}
                    onDelete={item.copyStatus === 'failed' ? () => onDeleteRequest(item.id) : undefined}
                />
            );
        },
        [currentSessionId, activeIds, interruptedIds, batchActive, isSelected, onToggleSelect, onOpenConversation, onEnterBatch, menuSessionId, onOpenMenu, onMenuDismiss, onStopSession, onRenameRequest, onCopySession, onDeleteRequest],
    );

    return (
        <View style={[styles.fill, !visible && styles.hidden]} pointerEvents={visible ? 'auto' : 'none'}>
            <FlatList
                style={styles.list}
                // 底部主导航是悬浮胶囊，列表末尾要留出它的高度。
                contentContainerStyle={[styles.listContent, {paddingBottom: LIST_BOTTOM_PADDING + MainTabBarMetrics.bottomClearance(insets.bottom)}]}
                data={sessions}
                keyExtractor={item => item.id}
                renderItem={renderItem}
                ListEmptyComponent={
                    <Text style={[styles.empty, {color: tokens.textSecondary}]}>{coreT({key: 'ui.project.empty_sessions'})}</Text>
                }
            />
        </View>
    );
}, (prev, next) => !prev.visible && !next.visible);

const LIST_BOTTOM_PADDING = 16;

const styles = StyleSheet.create({
    fill: {flex: 1, minHeight: 0},
    hidden: {display: 'none'},
    list: {flex: 1},
    listContent: {paddingHorizontal: 16, paddingTop: 8},
    empty: {textAlign: 'center', marginTop: 32},
});
