/**
 * 拉取模型页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const providerFetchModelsStyles = StyleSheet.create(theme => ({
    searchWrap: {paddingBottom: 10},
    searchField: {backgroundColor: theme.surface},
    addedTag: {fontSize: 12, flexShrink: 0, color: theme.textSecondary},
    saveError: {fontSize: 12, lineHeight: 16, textAlign: 'center', marginTop: 8, color: theme.danger},
}));
