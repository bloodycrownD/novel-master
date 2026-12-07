/**
 * 搜索引擎列表页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {helpPanel} from '../../shared/panel.styles';
import {sectionTitle} from '../../shared/text.styles';

export const searchEnginesStyles = StyleSheet.create(theme => ({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: theme.spaceSm},
    helpPanel: {...helpPanel(theme)},
    helpTitle: {...sectionTitle(theme)},
}));
