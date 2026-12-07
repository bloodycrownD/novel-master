/**
 * Composer 状态 chip 样式（exp/unistyles 迁入 src/styles）。
 *
 * chips 段 CSS（`src/web/chat-conversation/styles/chat-conversation.css` 的
 * `.chips__row` / `.chip` / `.chip__label`）的数值全部来自本表；断言从 web 侧的
 * `dock-style-reference.ts` 转出这里取，避免在测试里手抄一份常量——手抄的那份一旦
 * 与组件分叉，样式相等断言就退化成「CSS vs 硬编码」，恒真且永不报警。
 */
import {StyleSheet} from 'react-native-unistyles';

export const attachmentDraftChipsStyles = StyleSheet.create(theme => ({
    row: {maxHeight: 36, marginBottom: 6},
    rowTransparent: {
        backgroundColor: 'transparent',
        marginBottom: theme.spaceXs,
    },
    content: {gap: 6, paddingRight: theme.spaceSm, alignItems: 'center'},
    chip: {
        flexDirection: 'row',
        alignItems: 'center',
        maxWidth: 200,
        paddingVertical: 6,
        paddingLeft: 10,
        paddingRight: 10,
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        backgroundColor: theme.surface,
        borderColor: theme.border,
    },
    label: {fontSize: theme.fontSm, flexShrink: 1, maxWidth: 160, color: theme.text},
}));
