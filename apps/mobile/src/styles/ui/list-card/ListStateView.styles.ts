/** 列表页状态视图样式：居中主列；消息色按种类（error 主题 danger，其余次级灰）。 */
import {StyleSheet} from 'react-native-unistyles';

export const listStateViewStyles = StyleSheet.create(theme => ({
    root: {alignItems: 'center', gap: 8, marginTop: 32, paddingHorizontal: 24},
    message: {
        fontSize: 14,
        lineHeight: 20,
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
