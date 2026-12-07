/** 单/双输入文本弹窗样式：center 居中卡片与 bottom 贴底 sheet 两档面板与表单排版。 */
import {StyleSheet} from 'react-native-unistyles';

export const textPromptModalStyles = StyleSheet.create(theme => ({
    panelCenter: {
        width: '100%',
        maxWidth: 360,
        // 居中卡片圆角 16：主题里没有对应档位，圆角 token 待补。
        borderRadius: 16,
        padding: 20,
    },
    panelBottom: {
        // 贴底 sheet 顶部圆角 12：同上，token 待补。
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
        padding: 20,
        paddingBottom: 32,
        gap: 8,
    },
    // center 面板无 gap，标题下间距由 titleCenter 自带 marginBottom 12（旧居中版值）；
    // bottom 靠 panel gap 8 还原旧 marginBottom 8，title 不能再加。
    title: {
        fontSize: 18,
        fontWeight: '600',
        textAlign: 'center',
        color: theme.text,
    },
    titleCenter: {
        fontSize: 18,
        fontWeight: '600',
        textAlign: 'center',
        marginBottom: 12,
        color: theme.text,
    },
    label: {
        fontSize: 13,
        marginBottom: 6,
        color: theme.textSecondary,
    },
    input: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        fontSize: 16,
        marginBottom: 8,
        color: theme.text,
        borderColor: theme.border,
        backgroundColor: theme.background,
    },
    actionsCenter: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 16,
        marginTop: 8,
    },
    actionsBottom: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 16,
        marginTop: 0,
    },
    btn: {
        paddingVertical: 8,
        paddingHorizontal: 4,
    },
    cancelText: {color: theme.textSecondary},
    // 可提交时主色、不可提交淡灰。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    confirmText: (canSubmit: boolean) => ({color: canSubmit ? theme.primary : theme.textTertiary, fontWeight: '600'}),
}));
