/**
 * 分组卡片外壳样式：PreferenceGroup（给相邻行画分隔线）与 SettingsCard（整块内容）共用。
 * 圆角 18 主题里没有对应档位，圆角 token 待补；卡底 surface、投影色 text（深浅模式各有明暗）。
 */
import {Platform} from 'react-native';
import {StyleSheet} from 'react-native-unistyles';

export const groupCardStyles = StyleSheet.create(theme => ({
    card: {
        borderRadius: 18,
        overflow: 'hidden',
        backgroundColor: theme.surface,
        shadowColor: theme.text,
        ...Platform.select({ios: {shadowOffset: {width: 0, height: 4}, shadowOpacity: 0.08, shadowRadius: 8}, android: {elevation: 2}}),
    },
}));
