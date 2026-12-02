import React from 'react';
import {StyleSheet} from 'react-native';
import {IconButton as PaperIconButton, Menu} from 'react-native-paper';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ProjectMenuAction} from '@/lib/hooks/projects/use-project-drawer';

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
                // MD2 主题下 Menu.Item 的图标色写死为文字色的淡化，传节点才能取主题色。
                leadingIcon={() => <PaperIconButton icon="pencil-outline" iconColor={tokens.primary} size={20} style={styles.menuIcon} />}
                onPress={() => onSelect('rename')}
                title={coreT({key: 'ui.common.rename'})}
                titleStyle={itemStyle}
            />
            <Menu.Item
                dense
                // MD2 主题下 Menu.Item 的图标色写死为文字色的淡化，传节点才能取主题色。
                leadingIcon={() => <PaperIconButton icon="content-copy" iconColor={tokens.primary} size={20} style={styles.menuIcon} />}
                onPress={() => onSelect('copy')}
                title={coreT({key: 'ui.project.copy'})}
                titleStyle={itemStyle}
            />
            <Menu.Item
                dense
                leadingIcon={() => <PaperIconButton icon="delete-outline" iconColor={tokens.primary} size={20} style={styles.menuIcon} />}
                onPress={() => onSelect('delete')}
                title={coreT({key: 'ui.common.delete'})}
                titleStyle={{color: tokens.danger}}
            />
        </Menu>
    );
}

const styles = StyleSheet.create({
    menuIcon: {margin: 0, width: 28},
});
