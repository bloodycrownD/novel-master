/**
 * 会话行：一条会话一张卡片（ListCard 基座，图标块 chat-outline）。
 * 复制中 / 失败的占位行点击不进入（进入拦截在 openConversation 另有一道并带
 * 提示，这里是列表交互层的硬拦），失败态行尾另有「删除」一键入口。
 */
import React from 'react';
import {IconButton} from 'react-native-paper';
import type {ChatSession} from '@novel-master/core/model/chat';
import {coreT} from '@/lib/infra/i18n/core';
import {Badge} from '@/ui/badge/Badge';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {ListCard} from '@/ui/list-card/ListCard';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {SessionBadge} from '@/lib/model/chat/session-row';
import {SessionRowMenu} from '@/components/chat/SessionRowMenu';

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

    return (
        <ListCard
            testID={`session-row-${session.id}`}
            accessibilityLabel={session.title ?? session.id}
            onPress={() => {
                // 占位行（copyStatus 非空）不可进入：点击就地吞掉（批量态勾选不受限，删除占位是合法操作）。
                if (!batchActive && session.copyStatus != null) {
                    return;
                }
                onPress();
            }}
            onLongPress={onLongPress}
            selected={selected}
            icon="chat-outline"
            tintByName={session.title ?? session.id}
            title={session.title ?? session.id}
            subtitle={meta}
            badges={
                <>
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
                </>
            }
            trailing={
                // 批量态：行原样保留，只是行尾的菜单位换成勾选框，进出批量态布局不跳。
                batchActive ? (
                    <BatchCheckbox checked={selected} onToggle={onPress} accessibilityLabel={selectLabel} testID={`session-check-${session.id}`} />
                ) : (
                    <>
                        {session.copyStatus === 'failed' && onDelete ? (
                            <IconButton icon="delete-outline" iconColor={tokens.primary} onPress={onDelete} accessibilityLabel={coreT({key: 'ui.common.delete'})} testID={`session-row-delete-${session.id}`} />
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
                    </>
                )
            }
        />
    );
}
