/** 偏好分组卡片样式：可选小标题（次级灰）与组说明（淡灰）、相邻行 hairline 分隔线。 */
import {StyleSheet} from 'react-native-unistyles';

export const preferenceGroupStyles = StyleSheet.create(theme => ({
    group: {gap: 10},
    title: {fontSize: theme.fontSm, fontWeight: '600', letterSpacing: 0.2, paddingHorizontal: 6, color: theme.textSecondary},
    hint: {fontSize: theme.fontSm, lineHeight: theme.lineHeightSm, paddingHorizontal: 6, color: theme.textTertiary},
    divider: {height: StyleSheet.hairlineWidth, marginLeft: theme.spaceLg, backgroundColor: theme.borderLight},
}));
