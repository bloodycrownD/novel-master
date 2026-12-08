/**
 * 会话行尾 ⋮ 菜单：停止生成（仅运行中）、重命名、复制、删除。
 * 复制中 / 失败的会话不能作为复制来源（core 会拒），「复制」项置灰。
 */
import React from 'react';
import {coreT} from '@/lib/infra/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {PopoverMenu, type PopoverMenuItem} from '@/ui/popover-menu/PopoverMenu';
import type {SessionMenuAction} from '@/lib/model/chat/session-row';

type Props = {
    sessionId: string;
    visible: boolean;
    running: boolean;
    /** copyStatus 非空：来源不能是占位，复制项禁用。 */
    copyBlocked: boolean;
    onOpen: () => void;
    onDismiss: () => void;
    onSelect: (action: SessionMenuAction) => void;
};

export function SessionRowMenu({sessionId, visible, running, copyBlocked, onOpen, onDismiss, onSelect}: Props) {
    const items: PopoverMenuItem[] = [
        // 选中即收起菜单（受控的显隐由宿主持有）。
        {label: coreT({key: 'ui.common.rename'}), line: 'edit', onPress: () => onSelect('rename')},
        {label: coreT({key: 'ui.transcript.menu.copy'}), line: 'copy', disabled: copyBlocked, onPress: () => onSelect('copy')},
        {label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: () => onSelect('delete')},
    ];
    return (
        <PopoverMenu
            visible={visible}
            onClose={onDismiss}
            testID={`session-menu-content-${sessionId}`}
            // 「停止生成」只在运行中出现在最前面。
            items={running ? [{label: coreT({key: 'ui.chat.stop_generating'}), line: 'zap', onPress: () => onSelect('stop')}, ...items] : items}
        >
            <IconButton line="dots" tone="primary" onPress={onOpen} accessibilityLabel={coreT({key: 'ui.common.more'})} testID={`session-row-menu-${sessionId}`} />
        </PopoverMenu>
    );
}
