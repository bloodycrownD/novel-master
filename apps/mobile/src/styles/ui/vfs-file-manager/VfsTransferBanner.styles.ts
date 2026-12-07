/** 「正在导入/导出」横幅样式：surfaceElevated 底、主题 primary 文字与转圈。 */
import {StyleSheet} from 'react-native-unistyles';

export const vfsTransferBannerStyles = StyleSheet.create(theme => ({
    banner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginHorizontal: 16,
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 10,
        backgroundColor: theme.surfaceElevated,
    },
    label: {fontSize: 13, color: theme.primary},
}));
