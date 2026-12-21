/** 全局导入导出加载条样式：安全区下方的悬浮胶囊，surfaceElevated 底、主题 primary 文字与转圈。 */
import {StyleSheet} from 'react-native-unistyles';

export const vfsTransferHostStyles = StyleSheet.create(theme => ({
    host: {
        position: 'absolute',
        left: 0,
        right: 0,
        zIndex: 1000,
        elevation: 1000,
        alignItems: 'center',
        paddingTop: theme.spaceXs,
    },
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
        paddingHorizontal: theme.spaceMd,
        paddingVertical: theme.spaceSm,
        borderRadius: theme.radiusFull,
        borderWidth: 1,
        borderColor: theme.border,
        backgroundColor: theme.surfaceElevated,
    },
    label: {fontSize: theme.fontSm, color: theme.primary},
}));
