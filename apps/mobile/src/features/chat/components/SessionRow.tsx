/**
 * 会话行：一条会话一张卡片——左侧 accent-soft 图标块（批量态换成勾选框）、
 * 中间标题 + 相对时间、右侧状态徽标与行尾菜单。复制中 / 失败的占位行点击不进入
 * （进入拦截在 openConversation 另有一道并带提示，这里是列表交互层的硬拦），
 * 失败态行尾另有「删除」一键入口。
 */
import React from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {IconButton} from 'react-native-paper';
import type {ChatSession} from '@novel-master/core/chat';
import {coreT} from '@/i18n/core';
import {Badge} from '@/ui/badge/Badge';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Scheme} from '@/ui/theme/scheme';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {SessionBadge} from '../types';
import {SessionRowMenu} from './SessionRowMenu';

type Props = {
    session: ChatSession;
    /** 相对时间行文案（含活跃后缀）；由调用方按运行态拼好。 */
    meta: string;
    isCurrent: boolean;
    batchActive: boolean;
    selected: boolean;
    badges: ReadonlyArray<SessionBadge>;
    onPress: () => void;
    onLongPress: () => void;
    onMenu: () => void;
    /** 菜单开合与动作分发由调用方持有；不传则不渲染菜单。 */
    menuVisible: boolean;
    menuRunning: boolean;
    menuCopyBlocked: boolean;
    onMenuDismiss: () => void;
    onMenuSelect: (action: 'stop' | 'rename' | 'copy' | 'delete') => void;
    /** 失败态的一键删除；非失败态不传。 */
    onDelete?: () => void;
};

export function SessionRow({
    session,
    meta,
    isCurrent,
    batchActive,
    selected,
    badges,
    onPress,
    onLongPress,
    onMenu,
    menuVisible,
    menuRunning,
    menuCopyBlocked,
    onMenuDismiss,
    onMenuSelect,
    onDelete,
}: Props) {
    const {tokens} = useTheme();
    // 图标块是主色的浅底（withAlpha 约 18% 不透明度），不用 primaryContainer：种子色饱和时容器色过重。
    const accentSoft = Scheme.withAlpha(tokens.primary, 0.18);
    const selectLabel = coreT({key: 'ui.common.select'}) + ' ' + (session.title ?? session.id);

    return (
        <Pressable
            testID={`session-row-${session.id}`}
            role="button"
            accessibilityLabel={session.title ?? session.id}
            onPress={() => {
                // 占位行（copyStatus 非空）不可进入：点击就地吞掉（批量态勾选不受限，删除占位是合法操作）。
                if (!batchActive && session.copyStatus != null) {
                    return;
                }
                onPress();
            }}
            onLongPress={onLongPress}
            style={[styles.card, selected ? {borderColor: tokens.primary} : null, {backgroundColor: tokens.surface, shadowColor: tokens.text}]}
        >
            <View style={[styles.tile, {backgroundColor: accentSoft}]}>
                <IconButton icon="chat-outline" iconColor={tokens.primary} size={20} style={styles.tileIcon} />
            </View>
            <View style={styles.main}>
                <Text style={[styles.title, {color: tokens.text}]} numberOfLines={1}>
                    {session.title ?? session.id}
                </Text>
                <Text style={[styles.sub, {color: tokens.textSecondary}]} numberOfLines={1}>
                    {meta}
                </Text>
            </View>
            {badges.map(badge => (
                <Badge key={badge.key} tone={badge.tone} variant={badge.variant} testID={`session-badge-${badge.key}-${session.id}`}>
                    {badge.label}
                </Badge>
            ))}
            {/* 「当前」是位置态徽标（不随运行态订阅变化），由行内按 isCurrent 判定；批量态也保留，行的内容宽度不跳。 */}
            {isCurrent ? (
                <Badge tone="neutral" variant="soft" testID={`session-badge-current-${session.id}`}>
                    {coreT({key: 'ui.common.current'})}
                </Badge>
            ) : null}
            {/* 批量态：行原样保留，只是行尾的菜单位换成勾选框，进出批量态布局不跳。 */}
            {batchActive ? (
                <BatchCheckbox checked={selected} onToggle={onPress} accessibilityLabel={selectLabel} testID={`session-check-${session.id}`} />
            ) : (
                <>
                    {session.copyStatus === 'failed' && onDelete ? (
                        <IconButton
                            icon="delete-outline"
                            iconColor={tokens.danger}
                            onPress={onDelete}
                            accessibilityLabel={coreT({key: 'ui.common.delete'})}
                            testID={`session-row-delete-${session.id}`}
                        />
                    ) : null}
                    {/* paper 的 Menu 会给锚点按钮上下各垫 6；限高 40，行高才和多选态的勾选框一致。 */}
                    <View style={styles.slot}>
                    <SessionRowMenu
                        sessionId={session.id}
                        visible={menuVisible}
                        running={menuRunning}
                        copyBlocked={menuCopyBlocked}
                        onOpen={onMenu}
                        onDismiss={onMenuDismiss}
                        onSelect={onMenuSelect}
                    />
                    </View>
                </>
            )}
        </Pressable>
    );
}

const styles = StyleSheet.create({
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 14,
        borderWidth: 2,
        borderColor: 'transparent',
        paddingHorizontal: 14,
        paddingVertical: 13,
        marginBottom: 10,
        ...Platform.select({
            android: {elevation: 1},
            ios: {shadowOffset: {width: 0, height: 1}, shadowOpacity: 0.08, shadowRadius: 3},
        }),
    },
    tile: {
        width: 40,
        height: 40,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    tileIcon: {margin: 0},
    slot: {height: 40, justifyContent: 'center'},
    main: {flex: 1, minWidth: 0, gap: 2},
    title: {fontSize: 15, fontWeight: '600'},
    sub: {fontSize: 13},
});
