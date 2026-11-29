import React from 'react';
import {Menu} from 'react-native-paper';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ProjectMenuAction} from '../hooks/use-project-drawer';

type Props = {
    projectId: string;
    visible: boolean;
    /** 已有图标（Material 或图片）时「设置图标」改叫「更换图标」，并多出「移除图标」。 */
    hasIcon: boolean;
    copying: boolean;
    onOpen: () => void;
    onDismiss: () => void;
    onSelect: (action: ProjectMenuAction) => void;
};

/** 行尾 ⋮ 菜单：重命名、复制项目、设置/更换图标、移除图标、删除。复制进行中整份菜单不可点。 */
export function ProjectRowMenu({
    projectId,
    visible,
    hasIcon,
    copying,
    onOpen,
    onDismiss,
    onSelect,
}: Props) {
    const {tokens} = useTheme();
    const itemStyle = {color: tokens.text};

    return (
        <Menu
            visible={visible}
            onDismiss={onDismiss}
            // 圆角取 token：paper 默认用 theme.roundness（4，视觉上接近直角），contentStyle 里显式给。
            contentStyle={{backgroundColor: tokens.surfaceElevated, borderRadius: tokens.menuCornerRadius}}
            testID={`project-menu-content-${projectId}`}
            anchor={
                <IconButton
                    icon="dots-vertical"
                    onPress={onOpen}
                    disabled={copying}
                    accessibilityLabel={coreT({key: 'ui.common.more'})}
                    testID={`project-menu-${projectId}`}
                />
            }
        >
            <Menu.Item
                dense
                leadingIcon="pencil-outline"
                onPress={() => onSelect('rename')}
                title={coreT({key: 'ui.common.rename'})}
                titleStyle={itemStyle}
            />
            <Menu.Item
                dense
                leadingIcon="content-copy"
                onPress={() => onSelect('copy')}
                title={coreT({key: 'ui.project.copy'})}
                titleStyle={itemStyle}
            />
            <Menu.Item
                dense
                leadingIcon="image-outline"
                onPress={() => onSelect('set-icon')}
                title={coreT({
                    key: hasIcon
                        ? 'ui.project.icon_change'
                        : 'ui.project.icon_set',
                })}
                titleStyle={itemStyle}
            />
            {hasIcon ? (
                <Menu.Item
                    dense
                    leadingIcon="image-off-outline"
                    onPress={() => onSelect('remove-icon')}
                    title={coreT({key: 'ui.project.icon_remove'})}
                    titleStyle={itemStyle}
                />
            ) : null}
            <Menu.Item
                dense
                leadingIcon="delete-outline"
                onPress={() => onSelect('delete')}
                title={coreT({key: 'ui.common.delete'})}
                titleStyle={{color: tokens.danger}}
            />
        </Menu>
    );
}
