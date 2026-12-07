/**
 * 工具组折叠卡样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {chatBubble} from '@/styles/shared/panel.styles';

export const toolCallGroupCardStyles = StyleSheet.create(theme => ({
    card: {...chatBubble(theme)},
    embedded: {
        alignSelf: 'stretch',
    },
    title: {fontSize: theme.fontSm, fontWeight: '600', color: theme.textSecondary},
    items: {marginTop: 6, gap: 6},
}));
