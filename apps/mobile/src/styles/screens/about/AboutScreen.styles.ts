/**
 * 关于页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const aboutStyles = StyleSheet.create(theme => ({
    header: {
        alignItems: 'center',
        paddingTop: theme.spaceXxl,
        paddingBottom: theme.spaceSm,
        gap: theme.spaceSm,
    },
    logoBox: {
        width: 64,
        height: 64,
        borderRadius: theme.radiusLg,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.surfaceElevated,
        borderColor: theme.borderLight,
    },
    title: {
        fontSize: 20,
        fontWeight: '600',
        color: theme.text,
    },
    version: {
        fontSize: theme.fontLg,
        color: theme.textSecondary,
    },
}));
