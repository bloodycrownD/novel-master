/**
 * 提示词叶子卡样式（exp/unistyles 迁入 src/styles）。
 * blockCard 形态（智能体配置同款）：1px 边 + 左 3px primary 粗条 + 10 圆角；
 * 底色沉一档（bgSecondary）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const promptTurnLeafCardStyles = StyleSheet.create(theme => ({
    card: {
        borderWidth: 1,
        borderLeftWidth: 3,
        borderRadius: 10,
        padding: theme.spaceMd,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.border,
        borderLeftColor: theme.primary,
    },
    preview: {fontSize: theme.fontSm, lineHeight: 17, color: theme.text},
}));
