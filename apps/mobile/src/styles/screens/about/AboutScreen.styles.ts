/**
 * 关于页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

/** 圆角 token 待补：主题里没有 16 这一档。 */
const LOGO_BOX_RADIUS = 16;

export const aboutStyles = StyleSheet.create(theme => ({
    header: {
        alignItems: 'center',
        paddingTop: 24,
        paddingBottom: 8,
        gap: 8,
    },
    logoBox: {
        width: 64,
        height: 64,
        borderRadius: LOGO_BOX_RADIUS,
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
        fontSize: 14,
        color: theme.textSecondary,
    },
}));
