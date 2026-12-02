import React from 'react';
import {Menu, useTheme as usePaperTheme} from 'react-native-paper';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ProjectMenuAction} from '../hooks/use-project-drawer';

type Props = {
    projectId: string;
    visible: boolean;
    copying: boolean;
    onOpen: () => void;
    onDismiss: () => void;
    onSelect: (action: ProjectMenuAction) => void;
};

/** 行尾 ⋮ 菜单：重命名、复制项目、设置图标、删除。复制进行中整份菜单不可点。 */
export function ProjectRowMenu({
    projectId,
    visible,
    copying,
    onOpen,
    onDismiss,
    onSelect,
}: Props) {
    const {tokens} = useTheme();
    const itemStyle = {color: tokens.text};
    // 菜单项图标色 paper 只从主题的 onSurfaceVariant 取：给每项一份改过这个键的主题，图标就是主题色。
    const paperTheme = usePaperTheme();
    const itemTheme = {...paperTheme, onSurfaceVariant: tokens.primary};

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
                    tone="primary"
                    onPress={onOpen}
                    disabled={copying}
                    accessibilityLabel={coreT({key: 'ui.common.more'})}
                    testID={`project-menu-${projectId}`}
                />
            }
        >
            <Menu.Item
                dense
                theme={itemTheme}
                leadingIcon="pencil-outline"
                onPress={() => onSelect('rename')}
                title={coreT({key: 'ui.common.rename'})}
                titleStyle={itemStyle}
            />
            <Menu.Item
                dense
                theme={itemTheme}
                leadingIcon="content-copy"
                onPress={() => onSelect('copy')}
                title={coreT({key: 'ui.project.copy'})}
                titleStyle={itemStyle}
            />
            <Menu.Item
                dense
                theme={itemTheme}
                leadingIcon="delete-outline"
                onPress={() => onSelect('delete')}
                title={coreT({key: 'ui.common.delete'})}
                titleStyle={{color: tokens.danger}}
            />
        </Menu>
    );
}
