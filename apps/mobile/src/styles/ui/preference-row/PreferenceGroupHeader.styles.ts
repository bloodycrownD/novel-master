/**
 * 分组卡片头样式：卡内第一行，左组名（15 号 600）、右状态小字（12 号）。
 * 状态色四档走 tone variants：tertiary 灰 / primary 强调 / success 绿 / warning 警示。
 */
import {StyleSheet} from 'react-native-unistyles';

export const preferenceGroupHeaderStyles = StyleSheet.create(theme => ({
    // 组名撑满剩余宽度，状态小字被推到右侧、紧贴行尾图标槽；间距与左右内边距都和 PreferenceRow.row 一致，状态小字才和各行的值右对齐。
    header: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceMd, minHeight: 44, paddingLeft: theme.spaceLg, paddingRight: 18},
    title: {flex: 1, fontSize: theme.fontXl, fontWeight: '600', color: theme.text},
    status: {
        fontSize: theme.fontSm,
        variants: {
            tone: {
                tertiary: {color: theme.textTertiary},
                primary: {color: theme.primary},
                success: {color: theme.success},
                warning: {color: theme.warning},
            },
        },
    },
}));
