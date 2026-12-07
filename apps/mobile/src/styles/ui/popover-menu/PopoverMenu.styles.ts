/** 锚定浮窗菜单样式：菜单卡片（主题 menuCornerRadius）、菜单项与遮罩（主题菜单档遮罩色）。 */
import {Platform} from 'react-native';
import {StyleSheet} from 'react-native-unistyles';

const CARD_WIDTH = 180;

export const popoverMenuStyles = StyleSheet.create(theme => ({
    scrim: {flex: 1, backgroundColor: theme.scrimMenu},
    card: {
        position: 'absolute',
        width: CARD_WIDTH,
        paddingVertical: 6,
        backgroundColor: theme.surfaceElevated,
        borderRadius: theme.menuCornerRadius,
        ...Platform.select({
            android: {elevation: 8},
            ios: {shadowColor: theme.shadowColor, shadowOffset: {width: 0, height: 10}, shadowOpacity: 0.16, shadowRadius: 30},
        }),
    },
    item: {height: 44, flexDirection: 'row', alignItems: 'center', gap: theme.spaceMd, paddingHorizontal: 14},
    // 文字色随所在项的禁用/danger 态（与 LineIcon 的 color props 同一次计算），以实参传入。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    label: (color: string) => ({fontSize: theme.fontXl, color}),
}));
