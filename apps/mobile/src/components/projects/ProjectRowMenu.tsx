import React from 'react';
import {coreT} from '@/lib/infra/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {PopoverMenu} from '@/ui/popover-menu/PopoverMenu';
import type {ProjectMenuAction} from '@/lib/hooks/projects/use-project-drawer';

type Props = {
    projectId: string;
    visible: boolean;
    copying: boolean;
    onOpen: () => void;
    onDismiss: () => void;
    onSelect: (action: ProjectMenuAction) => void;
};

/** 行尾 ⋮ 菜单：重命名、复制项目、删除。复制进行中整份菜单不可点。 */
export function ProjectRowMenu({
    projectId,
    visible,
    copying,
    onOpen,
    onDismiss,
    onSelect,
}: Props) {
    return (
        <PopoverMenu
            visible={visible}
            onClose={onDismiss}
            testID={`project-menu-content-${projectId}`}
            items={[
                // 选中即收起菜单（受控的显隐由宿主持有）。
                {label: coreT({key: 'ui.common.rename'}), line: 'edit', onPress: () => onSelect('rename')},
                {label: coreT({key: 'ui.project.copy'}), line: 'copy', onPress: () => onSelect('copy')},
                {label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: () => onSelect('delete')},
            ]}
        >
            <IconButton line="dots" tone="primary" onPress={onOpen} disabled={copying} accessibilityLabel={coreT({key: 'ui.common.more'})} testID={`project-menu-${projectId}`} />
        </PopoverMenu>
    );
}
