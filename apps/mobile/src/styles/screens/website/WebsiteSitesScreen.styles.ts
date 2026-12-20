/**
 * 网站站点列表页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {helpPanel} from '../../shared/panel.styles';
import {sectionTitle} from '../../shared/text.styles';

// nm-style: keep-tmp-rule — 样式表文件名沿用 <屏幕>.styles.ts 约定，导出名去掉 Screen 段只保留功能前缀。
export const websiteSitesStyles = StyleSheet.create(theme => ({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: theme.spaceSm},
    badges: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceXs},
    helpPanel: {...helpPanel(theme)},
    helpTitle: {...sectionTitle(theme)},
}));
