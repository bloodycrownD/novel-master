/** 底部菜单（ModalShell bottom sheet）样式：菜单面板、标题与菜单项（hairline 分隔）。 */
import {StyleSheet} from 'react-native-unistyles';

export const bottomSheetMenuStyles = StyleSheet.create(theme => ({
    sheet: {
        // 底部 sheet 顶部圆角走通用中档 12（radiusMd；菜单语义档 menuCornerRadius 只归锚定菜单，不借）。
        borderTopLeftRadius: theme.radiusMd,
        borderTopRightRadius: theme.radiusMd,
        overflow: 'hidden',
    },
    title: {
        textAlign: 'center',
        paddingVertical: theme.spaceMd,
        fontSize: theme.fontMd,
        color: theme.textSecondary,
    },
    item: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceMd,
        paddingVertical: theme.spaceLg,
        paddingHorizontal: theme.spaceXl,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.border,
    },
    // 菜单项文字色随禁用/danger 态分叉（normal 正文 / disabled 三级灰 / danger 提示色）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    itemText: (state: 'text' | 'disabled' | 'danger') => {
        const color = {text: theme.text, disabled: theme.textTertiary, danger: theme.danger}[state];
        return {fontSize: theme.fontXxl, color};
    },
    cancelText: {fontSize: theme.fontXxl, color: theme.textSecondary},
}));
