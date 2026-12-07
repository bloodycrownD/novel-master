/** 折叠卡片样式：头部行、chevron（淡灰）、展开内容下沿的 hairline 分隔线。 */
import {StyleSheet} from 'react-native-unistyles';
import {rowHeader} from '@/styles/shared/layout.styles';

export const collapsibleCardStyles = StyleSheet.create(theme => ({
    header: {...rowHeader(theme)},
    headerText: {flex: 1, minWidth: 0},
    chevron: {fontSize: 10, color: theme.textTertiary},
    divider: {
        borderBottomColor: theme.borderLight,
        borderBottomWidth: StyleSheet.hairlineWidth,
        marginBottom: theme.spaceSm,
        paddingBottom: theme.spaceSm,
    },
}));
