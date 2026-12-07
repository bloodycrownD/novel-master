/**
 * 文件预览（markdown / 纯文本 / front matter 卡）样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {monoText} from '@/styles/shared/text.styles';

export const fileMarkdownPreviewStyles = StyleSheet.create(theme => ({
    root: {gap: theme.spaceLg},
    fillRoot: {flex: 1, minHeight: 0},
    webBody: {flex: 1, minHeight: 0},
    rnBodyScroll: {flex: 1, minHeight: 0},
    rnBodyContent: {flexGrow: 1},
    empty: {fontSize: theme.fontLg, color: theme.textSecondary},
    // 纯文本正文与 SmartSortRuleEditor resultText 同款（shared 预设 monoText）。
    plain: {...monoText(theme)},
    fmCard: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        padding: theme.spaceMd,
        gap: theme.spaceSm,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.border,
    },
    fmTitle: {
        fontSize: theme.fontSm,
        fontWeight: '600',
        textTransform: 'uppercase',
        letterSpacing: 0.5,
        color: theme.textSecondary,
    },
    fmRow: {gap: 2},
    fmKey: {fontSize: theme.fontSm, fontWeight: '500', color: theme.textSecondary},
    fmValue: {fontSize: theme.fontXl, lineHeight: 21, color: theme.text},
    mdEmptyBody: {color: theme.textSecondary, fontSize: theme.fontLg},
    fmEmpty: {color: theme.textSecondary, fontSize: theme.fontMd},
}));
