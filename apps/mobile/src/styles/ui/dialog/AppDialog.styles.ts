/** 居中弹窗卡片样式（遮罩 / 卡片底与圆角 / 标题行）；进出场动画值留在组件内联。 */
import {Platform} from 'react-native';
import {StyleSheet} from 'react-native-unistyles';
import {fill} from '@/styles/shared/layout.styles';

export const appDialogStyles = StyleSheet.create(theme => ({
    fill: {...fill(theme)},
    scrim: {alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, backgroundColor: theme.scrimDialog},
    card: {
        alignSelf: 'stretch',
        paddingVertical: 22,
        paddingHorizontal: 18,
        // 卡片宽度不超过 420，平板 / 横屏上不会拉成一长条。
        maxWidth: 420,
        width: '100%',
        backgroundColor: theme.surfaceElevated,
        borderRadius: theme.dialogCornerRadius,
        ...Platform.select({
            android: {elevation: 12},
            ios: {shadowColor: theme.shadowColor, shadowOffset: {width: 0, height: 12}, shadowOpacity: 0.2, shadowRadius: 32},
        }),
    },
    titleRow: {flexDirection: 'row', alignItems: 'center', marginBottom: 14},
    title: {fontSize: 17, fontWeight: '600', color: theme.text},
    titleWithExtra: {...fill(theme)},
}));
