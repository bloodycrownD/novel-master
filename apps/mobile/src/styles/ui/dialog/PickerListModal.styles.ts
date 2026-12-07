/** 列表单选弹窗骨架样式：底部 sheet、行（hairline 分隔）、搜索框、错误/空态/取消。 */
import {StyleSheet} from 'react-native-unistyles';

export const pickerListModalStyles = StyleSheet.create(theme => ({
    sheet: {
        maxHeight: '70%',
        // 底部 sheet 顶部圆角走通用中档 12（radiusMd；菜单语义档 menuCornerRadius 只归锚定菜单，不借）。
        borderTopLeftRadius: theme.radiusMd,
        borderTopRightRadius: theme.radiusMd,
        paddingTop: theme.spaceLg,
        paddingBottom: theme.spaceXxl,
    },
    title: {
        fontSize: theme.fontTitle,
        fontWeight: '600',
        textAlign: 'center',
        marginBottom: theme.spaceSm,
        color: theme.text,
    },
    subtitle: {
        fontSize: theme.fontMd,
        textAlign: 'center',
        marginBottom: theme.spaceSm,
        paddingHorizontal: theme.spaceLg,
        color: theme.textSecondary,
    },
    loader: {marginVertical: theme.spaceXxl},
    center: {alignItems: 'center', gap: theme.spaceMd, padding: theme.spaceXxl},
    error: {textAlign: 'center', lineHeight: theme.lineHeightMd, color: theme.danger},
    retryText: {fontWeight: '600', color: theme.primary},
    empty: {textAlign: 'center', padding: theme.spaceXxl, color: theme.textSecondary},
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
    searchInput: {flex: 1, fontSize: theme.fontLg, padding: 0, height: 40, color: theme.text},
    list: {flexShrink: 1},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: theme.spaceLg,
        paddingVertical: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
        gap: theme.spaceSm,
    },
    rowSelected: {backgroundColor: theme.background},
    cancelBtn: {alignItems: 'center', paddingTop: theme.spaceMd},
    cancelText: {color: theme.textSecondary},
}));
