/**
 * 子代理会话只读浏览页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const subagentSessionStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    center: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
    },
    emptyText: {color: theme.textSecondary},
    interruptedBanner: {
        alignSelf: 'center',
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.danger,
    },
    interruptedText: {
        fontSize: 12,
        fontWeight: '600',
        color: theme.danger,
    },
    stopBtn: {
        position: 'absolute',
        right: 16,
        bottom: 24,
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: theme.radiusFull,
        borderWidth: 1,
        elevation: 4,
        backgroundColor: theme.danger,
        borderColor: theme.border,
    },
    stopBtnText: {
        color: theme.alwaysWhite,
        fontSize: 14,
        fontWeight: '600',
    },
}));
