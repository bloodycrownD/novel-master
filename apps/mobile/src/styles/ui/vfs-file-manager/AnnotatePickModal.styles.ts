/** 批注挑选弹窗样式：居中卡片、批注列表与取消行。 */
import {StyleSheet} from 'react-native-unistyles';

export const annotatePickModalStyles = StyleSheet.create(theme => ({
    overlay: {
        paddingHorizontal: 28,
    },
    card: {
        width: '100%',
        borderRadius: theme.radiusMd,
        paddingTop: theme.spaceLg,
        paddingBottom: theme.spaceSm,
        maxHeight: '70%',
    },
    title: {
        fontSize: 17,
        fontWeight: '600',
        textAlign: 'center',
        marginBottom: theme.spaceSm,
        paddingHorizontal: theme.spaceLg,
        color: theme.text,
    },
    list: {
        paddingHorizontal: theme.spaceXs,
    },
    item: {
        paddingVertical: 14,
        paddingHorizontal: theme.spaceLg,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.borderLight,
    },
    itemText: {
        fontSize: theme.fontXl,
        lineHeight: 22,
        color: theme.text,
    },
    cancel: {
        alignItems: 'center',
        paddingVertical: 14,
    },
    cancelText: {color: theme.textSecondary},
}));
