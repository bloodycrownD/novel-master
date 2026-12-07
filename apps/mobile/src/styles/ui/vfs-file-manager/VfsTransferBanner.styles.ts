/** 「正在导入/导出」横幅样式：surfaceElevated 底、主题 primary 文字与转圈。 */
import {StyleSheet} from 'react-native-unistyles';

export const vfsTransferBannerStyles = StyleSheet.create(theme => ({
    banner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
        marginHorizontal: theme.spaceLg,
        marginTop: theme.spaceSm,
        paddingHorizontal: theme.spaceMd,
        paddingVertical: theme.spaceSm,
        borderRadius: 10,
        backgroundColor: theme.surfaceElevated,
    },
    label: {fontSize: theme.fontMd, color: theme.primary},
}));
