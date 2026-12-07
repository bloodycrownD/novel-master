/** 数字步进器样式：surfaceVariant 底全圆角胶囊槽、加减按钮与数值。 */
import {StyleSheet} from 'react-native-unistyles';

export const stepperStyles = StyleSheet.create(theme => ({
    slot: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        height: 38,
        paddingVertical: 1,
        backgroundColor: theme.surfaceVariant,
        borderRadius: theme.radiusFull,
    },
    slotDisabled: {opacity: 0.45},
    button: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    count: {
        minWidth: 44,
        textAlign: 'center',
        fontSize: 15,
        fontWeight: '600',
        fontVariant: ['tabular-nums'],
        color: theme.text,
    },
}));
