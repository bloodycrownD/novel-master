/** 批量操作胶囊样式（与 MainTabBar 容器同几何、与 Tabs dock 档同卡片外观）。 */
import {Platform} from 'react-native';
import {StyleSheet} from 'react-native-unistyles';
import {MainTabBarMetrics} from '@/lib/logic/main-tab-bar/main-tab-bar-metrics';

/** 单颗操作项的高度 = 胶囊本体 48 减上下内衬 4。 */
const ACTION_HEIGHT = 40;

export const batchActionCapsuleStyles = StyleSheet.create(theme => ({
    // 与 MainTabBar 的容器同几何：绝对定位贴底、上方留 TOP_PADDING、水平 16（dock 档胶囊的通栏边距）。
    host: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingTop: MainTabBarMetrics.TOP_PADDING,
        paddingHorizontal: theme.spaceLg,
    },
    // 与主导航胶囊同款卡片外观（Tabs dock 档）：白底细边投影、全圆角、内衬 4。操作项竖向撑满，图标加文字在项内居中。
    capsule: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'stretch',
        borderRadius: 24,
        borderWidth: StyleSheet.hairlineWidth,
        backgroundColor: theme.tabBarBackground,
        borderColor: theme.borderLight,
        padding: theme.spaceXs,
        ...Platform.select({
            android: {elevation: 2},
            ios: {shadowColor: theme.shadowColor, shadowOffset: {width: 0, height: 4}, shadowOpacity: 0.06, shadowRadius: 12},
        }),
    },
    action: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        height: ACTION_HEIGHT,
        borderRadius: 20,
    },
    // 带 menu 的操作项外层 PopoverMenu 包壳：在胶囊行里与普通操作项等宽。
    menuAnchor: {flex: 1},
    // 文字色随所在操作项的禁用/danger 态（与 LineIcon 的 color props 同一次计算），
    // 以实参传入——按项分叉若走 variants 需经 useVariants（hook），map 里逐项调用不合法。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    label: (color: string) => ({fontSize: theme.fontSm, color}),
}));
