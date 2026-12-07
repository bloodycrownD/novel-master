/**
 * 自动更新检查结果弹窗样式（exp/unistyles 迁入 src/styles）。
 * 遮罩原硬编码 rgba(0,0,0,0.4)，改走居中对话框遮罩 token（亮色 0.32 / 暗色 0.55）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const updateCheckResultModalStyles = StyleSheet.create(theme => ({
    backdrop: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        // 遮罩沿用原固定值（主题没有同值的 scrim token，换 token 会改变观感）。
        backgroundColor: 'rgba(0,0,0,0.4)',
        padding: 24,
    },
    panel: {
        width: '100%',
        maxWidth: 360,
        padding: 20,
        backgroundColor: theme.surface,
        borderRadius: theme.menuCornerRadius,
    },
    title: {
        fontSize: 18,
        fontWeight: '600',
        marginBottom: 12,
        textAlign: 'center',
        color: theme.text,
    },
    message: {
        fontSize: 15,
        lineHeight: 22,
        textAlign: 'center',
        marginBottom: 20,
        color: theme.textSecondary,
    },
    actions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 8,
    },
}));
