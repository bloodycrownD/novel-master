/** 弹窗/底部 sheet 统一骨架样式：panel 底色取主题；定位容器按 variant 三档。 */
import {StyleSheet} from 'react-native-unistyles';
import {fill} from '@/styles/shared/layout.styles';

export const modalShellStyles = StyleSheet.create(theme => ({
    // 遮罩色放 root（而非定位容器）：KAV 加的 paddingBottom 区域也属于 root 的
    // padding box，会被 backgroundColor 覆盖，键盘弹起后底部不透白条。
    // （默认遮罩色由组件按 backdropOpacity 现算，见 ModalShell。）
    root: {...fill(theme)},
    center: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: theme.spaceXxl,
    },
    bottom: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    // left 抽屉专用：横向布局，面板在左、遮罩占右侧剩余空间（见 ModalShell 的 leftBackdrop 注释）。
    // 不能复用 bottom（纵向 flex-end 会把面板堆到屏幕底部且高度塌陷）。
    left: {
        flex: 1,
        flexDirection: 'row',
    },
    panel: {backgroundColor: theme.surfaceElevated},
    leftBackdrop: {...fill(theme)},
}));
