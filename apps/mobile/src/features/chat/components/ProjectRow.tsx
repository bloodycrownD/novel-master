/**
 * 项目行：一条项目一张卡片（ListCard 基座，与会话行 / 文件行同款）——左侧图标块（自动 emoji /
 * 自选 emoji / 图片，批量态换成勾选框）、项目名、「当前」徽标、行尾菜单。
 */
import React from 'react';
import {View} from 'react-native';
import type {ChatProject} from '@novel-master/core/chat';
import {coreT} from '@/i18n/core';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Badge} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import type {ProjectMenuAction} from '../hooks/use-project-drawer';
import type {ProjectIconChoice} from '@/lib/repository/project-icon.repository';
import {ProjectIcon} from './ProjectIcon';
import {ProjectRowMenu} from './ProjectRowMenu';

type Props = {
    project: ChatProject;
    isCurrent: boolean;
    /** 图标选择（自选 emoji 或图片引用）；没有自定义图标时不传，行显示自动 emoji。 */
    iconChoice?: ProjectIconChoice | null;
    batchActive: boolean;
    selected: boolean;
    copying: boolean;
    menuOpen: boolean;
    onPress: () => void;
    onToggle: () => void;
    onOpenMenu: () => void;
    onMenuDismiss: () => void;
    onMenuSelect: (action: ProjectMenuAction) => void;
};

export function ProjectRow({project, isCurrent, iconChoice, batchActive, selected, copying, menuOpen, onPress, onToggle, onOpenMenu, onMenuDismiss, onMenuSelect}: Props) {
    const selectLabel = coreT({key: 'ui.common.select'}) + ' ' + project.name;
    return (
        <ListCard
            testID={`project-row-${project.id}`}
            accessibilityLabel={project.name}
            onPress={batchActive ? onToggle : onPress}
            selected={selected}
            icon={<ProjectIcon projectId={project.id} iconChoice={iconChoice} />}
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
