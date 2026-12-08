/**
 * 提示词内联输入包装样式（UX 简化；exp/unistyles 迁入 src/styles）。
 * inlineInput 的集中限高（8 行）常量来自 lib/logic/agents/prompt-collapse。
 */
import {StyleSheet} from 'react-native-unistyles';
import {PROMPT_INLINE_MAX_HEIGHT} from '@/lib/model/agents/prompt-collapse';

export const expandablePromptInputStyles = StyleSheet.create(theme => ({
    root: {gap: 6},
    // label 行：label 居左、全屏按钮居右（标准表单动作位，按钮不再浮在输入区上）。
    labelRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: theme.spaceSm,
    },
    labelText: {fontSize: theme.fontMd, fontWeight: '500', flexShrink: 1, color: theme.textSecondary},
    // icon 按钮：28×28 触达区（hitSlop 再外扩 8），字形与 desktop 同款 ⛶。
    openBtn: {
        flexShrink: 0,
        minWidth: 28,
        minHeight: 28,
        alignItems: 'center',
        justifyContent: 'center',
    },
    openGlyph: {fontSize: 20, lineHeight: 24, fontWeight: '600', color: theme.textSecondary},
    // 禁用灰显（只读详情），与表单组件禁用态同档。
    openBtnDisabled: {opacity: 0.55},
    // 集中管理内联限高（8 行），调用点统一吃这份补充样式。
    inlineInput: {
        maxHeight: PROMPT_INLINE_MAX_HEIGHT,
    },
}));
