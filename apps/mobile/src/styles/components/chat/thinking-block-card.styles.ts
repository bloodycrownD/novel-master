/**
 * 思考块卡样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {chatBubble} from '@/styles/shared/panel.styles';

export const thinkingBlockCardStyles = StyleSheet.create(theme => ({
    card: {...chatBubble(theme)},
    embedded: {
        alignSelf: 'stretch',
    },
    title: {fontSize: theme.fontSm, fontWeight: '600', color: theme.textSecondary},
    body: {fontSize: theme.fontMd, lineHeight: 19, marginTop: 6, color: theme.textSecondary},
}));
