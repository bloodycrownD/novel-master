/**
 * 子代理会话只读浏览页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {screenFill} from '@/styles/shared/layout.styles';

export const subagentSessionStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    center: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: theme.spaceXxl,
    },
    emptyText: {color: theme.textSecondary},
    interruptedBanner: {
        alignSelf: 'center',
        marginTop: theme.spaceSm,
        paddingHorizontal: theme.spaceMd,
        paddingVertical: theme.spaceXs,
        borderRadius: theme.radiusSm,
        borderWidth: 1,
        borderColor: theme.danger,
    },
    interruptedText: {
        fontSize: theme.fontSm,
        fontWeight: '600',
        color: theme.danger,
    },
    stopBtn: {
        position: 'absolute',
        right: theme.spaceLg,
        bottom: theme.spaceXxl,
        paddingHorizontal: theme.spaceLg,
        paddingVertical: 10,
        borderRadius: theme.radiusFull,
        borderWidth: 1,
        elevation: 4,
        backgroundColor: theme.danger,
        borderColor: theme.border,
    },
    stopBtnText: {
        color: theme.alwaysWhite,
        fontSize: theme.fontLg,
        fontWeight: '600',
    },
}));
