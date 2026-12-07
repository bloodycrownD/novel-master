/** 批量态头部条样式。 */
import {StyleSheet} from 'react-native-unistyles';

export const batchBarStyles = StyleSheet.create(theme => ({
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 56,
        paddingHorizontal: theme.spaceXs,
    },
    count: {
        flex: 1,
        marginLeft: theme.spaceMd,
        color: theme.text,
    },
}));
