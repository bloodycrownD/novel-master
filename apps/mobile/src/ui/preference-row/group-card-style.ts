/**
 * 分组卡片外壳样式：PreferenceGroup（给相邻行画分隔线）与 SettingsCard（整块内容）共用。
 * 圆角 18 主题里没有对应档位，圆角 token 待补。
 */
import {Platform, StyleSheet} from 'react-native';

export const GROUP_CARD_STYLE = StyleSheet.create({
    card: {borderRadius: 18, overflow: 'hidden', ...Platform.select({ios: {shadowOffset: {width: 0, height: 4}, shadowOpacity: 0.08, shadowRadius: 8}, android: {elevation: 2}})},
}).card;
