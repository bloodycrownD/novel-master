/**
 * 侧滑容器样式。遮罩底色只有写死黑色一种取法：token 里没有 scrim 角色，
 * text 在深色下是浅色不能代替（历史拍板，保留字面量）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill} from '@/styles/shared/layout.styles';

export const drawerStyles = StyleSheet.create(theme => ({
    root: {
        flex: 1,
        flexDirection: 'row',
    },
    end: {
        justifyContent: 'flex-end',
    },
    scrim: {
        ...StyleSheet.absoluteFill,
        backgroundColor: '#000000',
    },
    fill: {...fill(theme)},
    panel: {
        height: '100%',
        backgroundColor: theme.surfaceElevated,
    },
}));
