/** 偏好开关样式：46×28 轨道（开 primary / 关 borderLight）+ 22 白滑块，全圆角。 */
import {Platform} from 'react-native';
import {StyleSheet} from 'react-native-unistyles';
import {disabledOpacity} from '@/styles/shared/control.styles';

// disabled 与共享预设 disabledOpacity 逐项一致 → 工厂体内展开预设函数（函数形态随主题
// 重算，形态约定见 shared/control.styles 头注）。
export const preferenceSwitchStyles = StyleSheet.create(theme => ({
    // 开关态作动态实参（按压/动画值仍在组件内联）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    track: (on: boolean) => ({width: 46, height: 28, justifyContent: 'center', padding: 3, backgroundColor: on ? theme.primary : theme.borderLight, borderRadius: theme.radiusFull}),
    thumb: {
        width: 22,
        height: 22,
        backgroundColor: theme.alwaysWhite,
        borderRadius: theme.radiusFull,
        ...Platform.select({
            ios: {shadowColor: theme.text, shadowOpacity: 0.25, shadowRadius: 3, shadowOffset: {width: 0, height: 1}},
            android: {elevation: 2},
        }),
    },
    disabled: {...disabledOpacity(theme)},
}));
