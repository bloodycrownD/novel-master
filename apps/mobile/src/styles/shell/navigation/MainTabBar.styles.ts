import {StyleSheet} from 'react-native-unistyles';
import {MainTabBarMetrics} from '@/lib/logic/main-tab-bar/main-tab-bar-metrics';

/** 底部主导航容器样式（纯布局；选中/图标颜色是图标 props，不在样式表）。 */
export const mainTabBarStyles = StyleSheet.create(theme => ({
    wrap: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingTop: MainTabBarMetrics.TOP_PADDING,
    },
    hidden: {display: 'none'},
}));
