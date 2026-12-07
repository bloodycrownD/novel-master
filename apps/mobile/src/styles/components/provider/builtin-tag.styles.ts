/**
 * 内置引擎徽标样式（exp/unistyles 迁入 src/styles）。
 * 底色 = primary 10% alpha（原 `${tokens.primary}1A` 口径不变）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const builtinTagStyles = StyleSheet.create(theme => ({
    tag: {
        alignSelf: 'center',
        paddingHorizontal: theme.spaceSm,
        paddingVertical: 3,
        borderRadius: theme.radiusFull,
        backgroundColor: `${theme.primary}1A`,
    },
    tagText: {
        fontSize: theme.fontSm,
        fontWeight: '600',
        color: theme.primary,
    },
}));
