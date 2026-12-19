/**
 * 编辑器屏外壳样式：toolbar 三段、标题（danger 变体取主题 danger）、
 * 保存/切换文字（disabled / 激活态取色）、预览区主题底。
 */
import {StyleSheet} from 'react-native-unistyles';
import {screenFill} from '@/styles/shared/layout.styles';

export const editorScreenShellStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    toolbar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
        paddingHorizontal: theme.spaceLg,
        paddingVertical: theme.spaceMd,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    toolbarBtn: {flexShrink: 0},
    toolbarTitle: {
        flex: 1,
        flexShrink: 1,
        minWidth: 0,
    },
    toolbarTitleText: {textAlign: 'center'},
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    titleText: (danger: boolean) => ({color: danger ? theme.danger : theme.textSecondary}),
    toolbarText: {fontSize: theme.fontLg, fontWeight: '600'},
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它），内联进渲染会失去主题响应。
    saveText: (disabled: boolean) => ({color: disabled ? theme.textSecondary : theme.primary}),
    // nm-style: keep-local — 同上。
    toggleText: (active: boolean) => ({color: active ? theme.primary : theme.textSecondary}),
    menuText: {color: theme.textSecondary},
    preview: {flex: 1, minHeight: 0, padding: theme.spaceMd, backgroundColor: theme.surface},
}));
