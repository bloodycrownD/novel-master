/**
 * 智能排序规则编辑页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {helpPanel} from '../../shared/panel.styles';
import {mutedBody, monoText, sectionTitle} from '../../shared/text.styles';

export const smartSortRuleEditorStyles = StyleSheet.create(theme => ({
    helpPanel: {...helpPanel(theme)},
    helpTitle: {...sectionTitle(theme)},
    helpScroll: {maxHeight: 420},
    helpBody: {...mutedBody(theme)},
    fieldLabel: {
        fontSize: theme.fontMd,
        marginBottom: theme.spaceXs,
        color: theme.textSecondary,
    },
    testInput: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        paddingHorizontal: theme.spaceMd,
        paddingVertical: 10,
        minHeight: 72,
        maxHeight: 140,
        fontSize: theme.fontXl,
        marginBottom: 10,
        color: theme.text,
        borderColor: theme.border,
        backgroundColor: theme.background,
    },
    tupleList: {
        marginTop: theme.spaceSm,
        gap: 2,
    },
    tupleRow: {
        fontFamily: 'monospace',
        fontSize: theme.fontSm,
        lineHeight: theme.lineHeightXs,
        color: theme.textSecondary,
    },
    resultBox: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: theme.radiusMd,
        padding: 14,
        minHeight: 56,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.borderLight,
    },
    resultText: {...monoText(theme)},
    // 测试结果的语义变体：待测/计数弱化、报错红（命中段高亮另用 matchedSegment）。
    resultTextMuted: {color: theme.textSecondary},
    resultTextError: {color: theme.danger},
    // 高亮渲染里命中段的 primary 变色（嵌套 Text 继承 monospace，只覆色）。
    matchedSegment: {color: theme.primary},
    resultCount: {
        fontSize: theme.fontSm,
        lineHeight: theme.lineHeightXs,
        marginTop: theme.spaceSm,
        color: theme.textSecondary,
    },
}));
