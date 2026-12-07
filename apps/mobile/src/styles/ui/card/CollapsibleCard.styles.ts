/** 折叠卡片样式：头部行、chevron（淡灰）、展开内容下沿的 hairline 分隔线。 */
import {StyleSheet} from 'react-native-unistyles';

export const collapsibleCardStyles = StyleSheet.create(theme => ({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    headerText: {flex: 1, minWidth: 0},
    chevron: {fontSize: 10, color: theme.textTertiary},
    divider: {
        borderBottomColor: theme.borderLight,
        borderBottomWidth: StyleSheet.hairlineWidth,
        marginBottom: 8,
        paddingBottom: 8,
    },
}));
