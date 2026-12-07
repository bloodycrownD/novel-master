/** 单/双输入文本弹窗样式：center 居中卡片与 bottom 贴底 sheet 两档面板与表单排版。 */
import {StyleSheet} from 'react-native-unistyles';
import {dialogTitle} from '@/styles/shared/text.styles';

export const textPromptModalStyles = StyleSheet.create(theme => ({
    panelCenter: {
        width: '100%',
        maxWidth: 360,
        // 居中卡片圆角走通用大档 16（radiusLg；dialogCornerRadius 是 20 档、值不同不换）。
        borderRadius: theme.radiusLg,
        padding: theme.spaceXl,
    },
    panelBottom: {
        // 贴底 sheet 顶部圆角走通用中档 12（radiusMd）。
        borderTopLeftRadius: theme.radiusMd,
        borderTopRightRadius: theme.radiusMd,
        padding: theme.spaceXl,
        paddingBottom: 32,
        gap: theme.spaceSm,
    },
    // center 面板无 gap，标题下间距由 titleCenter 自带 marginBottom 12（旧居中版值）；
    // bottom 靠 panel gap 8 还原旧 marginBottom 8，title 不能再加。
    title: {
        fontSize: theme.fontTitle,
        fontWeight: '600',
        textAlign: 'center',
        color: theme.text,
    },
    titleCenter: {...dialogTitle(theme)},
    label: {
        fontSize: theme.fontMd,
        marginBottom: 6,
        color: theme.textSecondary,
    },
    input: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        paddingHorizontal: theme.spaceMd,
        paddingVertical: 10,
        fontSize: theme.fontXxl,
        marginBottom: theme.spaceSm,
        color: theme.text,
        borderColor: theme.border,
        backgroundColor: theme.background,
    },
    actionsCenter: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: theme.spaceLg,
        marginTop: theme.spaceSm,
    },
    actionsBottom: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: theme.spaceLg,
        marginTop: 0,
    },
    btn: {
        paddingVertical: theme.spaceSm,
        paddingHorizontal: theme.spaceXs,
    },
    cancelText: {color: theme.textSecondary},
    // 可提交时主色、不可提交淡灰。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    confirmText: (canSubmit: boolean) => ({color: canSubmit ? theme.primary : theme.textTertiary, fontWeight: '600'}),
}));
