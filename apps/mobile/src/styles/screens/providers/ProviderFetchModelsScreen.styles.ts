/**
 * 拉取模型页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const providerFetchModelsStyles = StyleSheet.create(theme => ({
    searchWrap: {paddingBottom: 10},
    searchField: {backgroundColor: theme.surface},
    addedTag: {fontSize: theme.fontSm, flexShrink: 0, color: theme.textSecondary},
    saveError: {fontSize: theme.fontSm, lineHeight: theme.lineHeightXs, textAlign: 'center', marginTop: theme.spaceSm, color: theme.danger},
}));
