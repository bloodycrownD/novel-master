/** 设置卡片样式：可选小标题（次级灰）与说明（淡灰）、卡内整体 14 边距（卡壳共用 group-card.styles）。 */
import {StyleSheet} from 'react-native-unistyles';

export const settingsCardStyles = StyleSheet.create(theme => ({
    group: {gap: 10},
    title: {fontSize: 12, fontWeight: '600', letterSpacing: 0.2, paddingHorizontal: 6, color: theme.textSecondary},
    hint: {fontSize: 12, lineHeight: 18, paddingHorizontal: 6, color: theme.textTertiary},
    card: {padding: 14},
}));
