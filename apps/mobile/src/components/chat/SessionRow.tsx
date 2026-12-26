/**
 * 会话行：一条会话一张卡片（ListCard 基座，图标块 chat-outline）。
 */
import React from 'react';
import type { Session } from '@novel-master/core/model/session';
import {coreT} from '@/lib/utils/i18n/core';
import {Badge} from '@/ui/badge/Badge';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {ListCard} from '@/ui/list-card/ListCard';
import type {SessionBadge} from '@/lib/model/chat/session-row';
import {SessionRowMenu} from '@/components/chat/SessionRowMenu';

type Props = {
    session: Session;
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
    onMenuDismiss: () => void;
    onMenuSelect: (action: 'stop' | 'rename' | 'copy' | 'delete') => void;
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
    onMenuDismiss,
    onMenuSelect,
}: Props) {
    const selectLabel = coreT({key: 'ui.common.select'}) + ' ' + (session.title ?? session.id);

    return (
        <ListCard
            testID={`session-row-${session.id}`}
            accessibilityLabel={session.title ?? session.id}
            onPress={onPress}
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
                    <SessionRowMenu
                        sessionId={session.id}
                        visible={menuVisible}
                        running={menuRunning}
                        onOpen={onMenu}
                        onDismiss={onMenuDismiss}
                        onSelect={onMenuSelect}
                    />
                )
            }
        />
    );
}
