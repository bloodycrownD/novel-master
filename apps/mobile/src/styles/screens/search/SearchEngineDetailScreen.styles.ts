/**
 * 搜索引擎详情页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const searchEngineDetailStyles = StyleSheet.create(theme => ({
    centered: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.background},
}));
