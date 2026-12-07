/** 列表单选弹窗骨架样式：底部 sheet、行（hairline 分隔）、搜索框、错误/空态/取消。 */
import {StyleSheet} from 'react-native-unistyles';

export const pickerListModalStyles = StyleSheet.create(theme => ({
    sheet: {
        maxHeight: '70%',
        // 底部 sheet 顶部圆角 12：主题里没有「sheet 顶部」对应档位，圆角 token 待补。
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
        paddingTop: 16,
        paddingBottom: 24,
    },
    title: {
        fontSize: 18,
        fontWeight: '600',
        textAlign: 'center',
        marginBottom: 8,
        color: theme.text,
    },
    subtitle: {
        fontSize: 13,
        textAlign: 'center',
        marginBottom: 8,
        paddingHorizontal: 16,
        color: theme.textSecondary,
    },
    loader: {marginVertical: 24},
    center: {alignItems: 'center', gap: 12, padding: 24},
    error: {textAlign: 'center', lineHeight: 20, color: theme.danger},
    retryText: {fontWeight: '600', color: theme.primary},
    empty: {textAlign: 'center', padding: 24, color: theme.textSecondary},
    search: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        height: 40,
        marginVertical: 2,
        borderRadius: 20,
        paddingHorizontal: 14,
        backgroundColor: theme.surfaceVariant,
    },
    searchInput: {flex: 1, fontSize: 14, padding: 0, height: 40, color: theme.text},
    list: {flexShrink: 1},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
        gap: 8,
    },
    rowSelected: {backgroundColor: theme.background},
    cancelBtn: {alignItems: 'center', paddingTop: 12},
    cancelText: {color: theme.textSecondary},
}));
