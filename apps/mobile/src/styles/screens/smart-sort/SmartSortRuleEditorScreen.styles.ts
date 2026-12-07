/**
 * 智能排序规则编辑页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const smartSortRuleEditorStyles = StyleSheet.create(theme => ({
    helpPanel: {
        borderRadius: 16,
        width: '100%',
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 8,
    },
    helpTitle: {fontSize: 17, fontWeight: '600', marginBottom: 14, color: theme.text},
    helpScroll: {maxHeight: 420},
    helpBody: {fontSize: 13, lineHeight: 19, color: theme.textSecondary},
    fieldLabel: {
        fontSize: 13,
        marginBottom: 4,
        color: theme.textSecondary,
    },
    testInput: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        minHeight: 72,
        maxHeight: 140,
        fontSize: 15,
        marginBottom: 10,
        color: theme.text,
        borderColor: theme.border,
        backgroundColor: theme.background,
    },
    tupleList: {
        marginTop: 8,
        gap: 2,
    },
    tupleRow: {
        fontFamily: 'monospace',
        fontSize: 12,
        lineHeight: 16,
        color: theme.textSecondary,
    },
    resultBox: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 12,
        padding: 14,
        minHeight: 56,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.borderLight,
    },
    resultText: {
        fontFamily: 'monospace',
        fontSize: 14,
        lineHeight: 20,
        color: theme.text,
    },
    // 测试结果的语义变体：待测/计数弱化、报错红（命中段高亮另用 matchedSegment）。
    resultTextMuted: {color: theme.textSecondary},
    resultTextError: {color: theme.danger},
    // 高亮渲染里命中段的 primary 变色（嵌套 Text 继承 monospace，只覆色）。
    matchedSegment: {color: theme.primary},
    resultCount: {
        fontSize: 12,
        lineHeight: 16,
        marginTop: 8,
        color: theme.textSecondary,
    },
}));
