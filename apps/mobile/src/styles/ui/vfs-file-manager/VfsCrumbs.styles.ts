/** 文件域面包屑样式：根/各级次级灰、分隔符淡灰、当前行主文字色（嵌套 Text 各自取色）。 */
import {Dimensions} from 'react-native';
import {StyleSheet} from 'react-native-unistyles';

export const vfsCrumbsStyles = StyleSheet.create(theme => ({
    // 面包屑最多占屏宽的 2/3：再长在中间省略；右侧按钮组不被挤压。
    // flexShrink：所在行比 2/3 屏还窄时跟着收。
    crumbs: {flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: theme.spaceSm, flexShrink: 1, maxWidth: Math.round(Dimensions.get('window').width * (2 / 3))},
    crumb: {flexShrink: 1, fontSize: theme.fontXl, fontWeight: '600', includeFontPadding: false, color: theme.text},
    crumbPart: {color: theme.textSecondary},
    crumbSep: {color: theme.textTertiary},
    folderIcon: {margin: 0, width: 24},
}));
