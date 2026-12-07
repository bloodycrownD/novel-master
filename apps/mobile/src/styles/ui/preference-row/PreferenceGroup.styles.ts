/** 偏好分组卡片样式：可选小标题（次级灰）与组说明（淡灰）、相邻行 hairline 分隔线。 */
import {StyleSheet} from 'react-native-unistyles';

export const preferenceGroupStyles = StyleSheet.create(theme => ({
    group: {gap: 10},
    title: {fontSize: 12, fontWeight: '600', letterSpacing: 0.2, paddingHorizontal: 6, color: theme.textSecondary},
    hint: {fontSize: 12, lineHeight: 18, paddingHorizontal: 6, color: theme.textTertiary},
    divider: {height: StyleSheet.hairlineWidth, marginLeft: 16, backgroundColor: theme.borderLight},
}));
