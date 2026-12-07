/**
 * 思考块卡样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const thinkingBlockCardStyles = StyleSheet.create(theme => ({
    card: {
        maxWidth: '85%',
        marginVertical: 4,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        backgroundColor: theme.bgSecondary,
        borderColor: theme.borderLight,
    },
    embedded: {
        alignSelf: 'stretch',
    },
    title: {fontSize: 12, fontWeight: '600', color: theme.textSecondary},
    body: {fontSize: 13, lineHeight: 19, marginTop: 6, color: theme.textSecondary},
}));
