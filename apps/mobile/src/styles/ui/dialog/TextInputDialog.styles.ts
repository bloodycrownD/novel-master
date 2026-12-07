/**
 * 文本输入弹窗与填充式输入框（DialogField）样式。输入框的描边/底色按状态分叉：
 * state variants（normal / focused / focused 带 alpha 主色底 / error 描 danger），
 * 优先级 error > focused 与原 if/else 同序。
 */
import {StyleSheet} from 'react-native-unistyles';
import {Scheme} from '@/ui/theme/scheme';

export type DialogFieldState = 'normal' | 'focused' | 'error';

export const textInputDialogStyles = StyleSheet.create(theme => ({
    // 输入框与行尾按钮（显示明文）横向排：行尾按钮贴输入框右侧，不落到输入框下方。
    field: {
        minHeight: 46,
        borderWidth: 1.5,
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: theme.fieldCornerRadius,
        variants: {
            state: {
                normal: {borderColor: 'transparent', backgroundColor: theme.surfaceVariant},
                focused: {borderColor: theme.primary, backgroundColor: Scheme.withAlpha(theme.primary, 0.06)},
                error: {borderColor: theme.danger, backgroundColor: theme.surfaceVariant},
            },
        },
    },
    // 上下各留 8，内容一行时由容器的最小高度撑到 46、文字居中；内容多了随内容增高。
    input: {
        fontSize: theme.fontXl,
        paddingVertical: theme.spaceSm,
        paddingHorizontal: 14,
        flex: 1,
        variants: {
            state: {
                normal: {color: theme.text},
                focused: {color: theme.text},
                error: {color: theme.danger},
            },
        },
    },
    mono: {fontFamily: 'monospace', fontSize: theme.fontMd},
    paste: {fontSize: theme.fontMd, paddingHorizontal: theme.spaceXs, color: theme.primary},
    subtitle: {fontSize: theme.fontSm, lineHeight: theme.lineHeightSm, marginTop: -8, marginBottom: theme.spaceMd, color: theme.textTertiary},
    tail: {height: 28, minWidth: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: theme.spaceXs},
    hint: {fontSize: theme.fontSm, marginTop: 6, marginLeft: theme.spaceXs, color: theme.danger},
    actions: {flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: theme.spaceXs, marginTop: 14},
}));
