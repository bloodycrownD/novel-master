/**
 * 底部菜单样式。遮罩底色只有写死黑色一种取法：token 里没有 scrim 角色，
 * text 在深色下是浅色不能代替（历史拍板，保留字面量）；sheet 顶部圆角 28 主题无对应档位。
 */
import {StyleSheet} from 'react-native-unistyles';

export const actionSheetStyles = StyleSheet.create(theme => ({
    scrim: {
        ...StyleSheet.absoluteFill,
        backgroundColor: '#000000',
    },
    fill: {
        flex: 1,
    },
    // 整屏容器整体上移：面板高度不用量测也不会首帧闪现在终位。
    container: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    sheet: {
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        overflow: 'hidden',
        backgroundColor: theme.surfaceElevated,
    },
    padX: {
        paddingHorizontal: 24,
    },
    title: {
        paddingTop: 20,
        paddingBottom: 8,
        color: theme.textSecondary,
    },
    item: {
        paddingVertical: 16,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.borderLight,
    },
    // 菜单项文字色随禁用/danger 态分叉（normal 正文 / disabled 三级灰 / danger 提示色）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    itemText: (state: 'text' | 'disabled' | 'danger') => {
        const color = {text: theme.text, disabled: theme.textTertiary, danger: theme.danger}[state];
        return {color};
    },
    cancel: {
        marginTop: 8,
    },
    cancelText: {color: theme.primary},
}));
