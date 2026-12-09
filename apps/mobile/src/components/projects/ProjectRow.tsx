/**
 * 项目行：一条项目一张卡片（ListCard 基座，与会话行 / 文件行同款）——左侧图标块（线框文件夹，批量态换成勾选框）、项目名、「当前」徽标、行尾菜单。
 */
import type {ChatProject} from '@novel-master/core/model/chat';
import {coreT} from '@/lib/utils/i18n/core';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Badge} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import type {ProjectMenuAction} from '@/lib/hooks/projects/use-project-drawer';
import {ProjectRowMenu} from '@/components/projects/ProjectRowMenu';

type Props = {
    project: ChatProject;
    isCurrent: boolean;
    batchActive: boolean;
    selected: boolean;
    copying: boolean;
    menuOpen: boolean;
    onPress: () => void;
    /** 长按进多选（与文件行 / 会话行同款）；批量态下长按不响应。 */
    onLongPress?: () => void;
    onToggle: () => void;
    onOpenMenu: () => void;
    onMenuDismiss: () => void;
    onMenuSelect: (action: ProjectMenuAction) => void;
};

export function ProjectRow({project, isCurrent, batchActive, selected, copying, menuOpen, onPress, onLongPress, onToggle, onOpenMenu, onMenuDismiss, onMenuSelect}: Props) {
    const selectLabel = coreT({key: 'ui.common.select'}) + ' ' + project.name;
    return (
        <ListCard
            testID={`project-row-${project.id}`}
            accessibilityLabel={project.name}
            onPress={batchActive ? onToggle : onPress}
            onLongPress={onLongPress}
            selected={selected}
            icon="folder-outline"
            tintByName={project.name}
            title={project.name}
            subtitle={copying ? coreT({key: 'ui.project.copying'}) : undefined}
            badges={
                isCurrent ? (
                    <Badge tone="neutral" variant="soft" testID={`project-current-${project.id}`}>
                        {coreT({key: 'ui.common.current'})}
                    </Badge>
                ) : null
            }
            // 批量态：行原样保留，只是行尾的菜单位换成勾选框，进出批量态布局不跳。
            trailing={
                batchActive ? (
                    <BatchCheckbox checked={selected} onToggle={onToggle} accessibilityLabel={selectLabel} testID={`project-check-${project.id}`} />
                ) : (
                    <ProjectRowMenu projectId={project.id} visible={menuOpen} copying={copying} onOpen={onOpenMenu} onDismiss={onMenuDismiss} onSelect={onMenuSelect} />
                )
            }
        />
    );
}
