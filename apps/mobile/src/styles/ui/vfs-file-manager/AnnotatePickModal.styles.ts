/** 批注挑选弹窗样式：居中卡片、批注列表与取消行。 */
import {StyleSheet} from 'react-native-unistyles';

export const annotatePickModalStyles = StyleSheet.create(theme => ({
    overlay: {
        paddingHorizontal: 28,
    },
    card: {
        width: '100%',
        borderRadius: 12,
        paddingTop: 16,
        paddingBottom: 8,
        maxHeight: '70%',
    },
    title: {
        fontSize: 17,
        fontWeight: '600',
        textAlign: 'center',
        marginBottom: 8,
        paddingHorizontal: 16,
        color: theme.text,
    },
    list: {
        paddingHorizontal: 4,
    },
    item: {
        paddingVertical: 14,
        paddingHorizontal: 16,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.borderLight,
    },
    itemText: {
        fontSize: 15,
        lineHeight: 22,
        color: theme.text,
    },
    cancel: {
        alignItems: 'center',
        paddingVertical: 14,
    },
    cancelText: {color: theme.textSecondary},
}));
