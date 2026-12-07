/** 批量态头部条样式。 */
import {StyleSheet} from 'react-native-unistyles';

export const batchBarStyles = StyleSheet.create(theme => ({
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 56,
        paddingHorizontal: 4,
    },
    count: {
        flex: 1,
        marginLeft: 12,
        color: theme.text,
    },
}));
