/** 列表页状态视图样式：居中主列；消息色按种类（error 主题 danger，其余次级灰）。 */
import {StyleSheet} from 'react-native-unistyles';

export const listStateViewStyles = StyleSheet.create(theme => ({
    root: {alignItems: 'center', gap: theme.spaceSm, marginTop: 32, paddingHorizontal: theme.spaceXxl},
    message: {
        fontSize: theme.fontLg,
        lineHeight: theme.lineHeightMd,
        textAlign: 'center',
        variants: {
            kind: {
                loading: {color: theme.textSecondary},
                error: {color: theme.danger},
                empty: {color: theme.textSecondary},
            },
        },
    },
}));
