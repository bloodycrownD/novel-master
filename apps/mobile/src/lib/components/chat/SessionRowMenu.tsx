/**
 * 会话行尾 ⋮ 菜单：停止生成（仅运行中）、重命名、复制、删除。
 * 复制中 / 失败的会话不能作为复制来源（core 会拒），「复制」项置灰。
 */
import React from 'react';
import {StyleSheet} from 'react-native';
import {IconButton as PaperIconButton, Menu} from 'react-native-paper';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {SessionMenuAction} from '@/lib/service/chat/types';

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
    const {tokens} = useTheme();
    const itemStyle = {color: tokens.text};

    return (
        <Menu
            visible={visible}
            onDismiss={onDismiss}
            // 圆角取 token：paper 默认用 theme.roundness（4，视觉上接近直角），contentStyle 里显式给。
            contentStyle={{backgroundColor: tokens.surfaceElevated, borderRadius: tokens.menuCornerRadius}}
            testID={`session-menu-content-${sessionId}`}
            anchor={
                <IconButton
                    icon="dots-vertical"
                    tone="primary"
                    onPress={onOpen}
                    accessibilityLabel={coreT({key: 'ui.common.more'})}
                    testID={`session-row-menu-${sessionId}`}
                />
            }
        >
            {running ? (
                <Menu.Item
                    dense
                    // MD2 主题下 Menu.Item 的图标色写死为文字色的淡化，传节点才能取主题色。
                    leadingIcon={() => <PaperIconButton icon="stop-circle" iconColor={tokens.primary} size={20} style={styles.menuIcon} />}
                    onPress={() => onSelect('stop')}
                    title={coreT({key: 'ui.chat.stop_generating'})}
                    titleStyle={itemStyle}
                />
            ) : null}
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
                leadingIcon={() => <PaperIconButton icon="content-copy" iconColor={tokens.primary} size={20} style={styles.menuIcon} />}
                disabled={copyBlocked}
                onPress={() => onSelect('copy')}
                title={coreT({key: 'ui.transcript.menu.copy'})}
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
