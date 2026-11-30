/**
 * 会话行（paper List.Item 风格，对照 ProjectRow）：标题、相对时间、徽标组、
 * 行尾菜单按钮。复制中 / 失败的占位行点击不进入（进入拦截在 openConversation
 * 另有一道并带提示，这里是列表交互层的硬拦），失败态行尾另有「删除」一键入口。
 */
import React from 'react';
import {List} from 'react-native-paper';
import type {ChatSession} from '@novel-master/core/chat';
import {coreT} from '@/i18n/core';
import {Badge} from '@/ui/badge/Badge';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {IconButton} from '@/ui/button/IconButton';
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
    const selectLabel = coreT({key: 'ui.common.select'}) + ' ' + (session.title ?? session.id);

    const left = () =>
        batchActive ? (
            <BatchCheckbox checked={selected} onToggle={onPress} accessibilityLabel={selectLabel} testID={`session-check-${session.id}`} />
        ) : null;

    const right = () => (
        <React.Fragment>
            {badges.map(badge => (
                <Badge key={badge.key} tone={badge.tone} variant={badge.variant} testID={`session-badge-${badge.key}-${session.id}`}>
                    {badge.label}
                </Badge>
            ))}
            {/* 「当前」是位置态徽标（不随运行态订阅变化），由行内按 isCurrent 判定，批量态隐藏。 */}
            {isCurrent && !batchActive ? (
                <Badge tone="primary" variant="solid" testID={`session-badge-current-${session.id}`}>
                    {coreT({key: 'ui.common.current'})}
                </Badge>
            ) : null}
            {batchActive ? null : (
                <React.Fragment>
                    {session.copyStatus === 'failed' && onDelete ? (
                        <IconButton
                            icon="delete-outline"
                            tone="danger"
                            onPress={onDelete}
                            accessibilityLabel={coreT({key: 'ui.common.delete'})}
                            testID={`session-row-delete-${session.id}`}
                        />
                    ) : null}
                    <SessionRowMenu
                        sessionId={session.id}
                        visible={menuVisible}
                        running={menuRunning}
                        copyBlocked={menuCopyBlocked}
                        onOpen={onMenu}
                        onDismiss={onMenuDismiss}
                        onSelect={onMenuSelect}
                    />
                </React.Fragment>
            )}
        </React.Fragment>
    );

    return (
        <List.Item
            testID={`session-row-${session.id}`}
            title={session.title ?? session.id}
            titleStyle={{color: tokens.text}}
            titleNumberOfLines={1}
            description={meta}
            descriptionStyle={{color: tokens.textSecondary}}
            descriptionNumberOfLines={1}
            style={selected ? {backgroundColor: tokens.primaryContainer} : undefined}
            onPress={() => {
                // 占位行（copyStatus 非空）不可进入：点击就地吞掉（批量态勾选不受限，删除占位是合法操作）。
                if (!batchActive && session.copyStatus != null) {
                    return;
                }
                onPress();
            }}
            onLongPress={onLongPress}
            left={left}
            right={right}
        />
    );
}
