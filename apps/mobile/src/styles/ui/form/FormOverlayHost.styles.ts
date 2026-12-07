/** 表单浮层宿主样式（纯布局）。 */
import {StyleSheet} from 'react-native-unistyles';
import {fill} from '@/styles/shared/layout.styles';

export const formOverlayHostStyles = StyleSheet.create(theme => ({
    wrapper: {...fill(theme)},
    host: {
        ...StyleSheet.absoluteFill,
        zIndex: 100,
        elevation: 100,
    },
    layer: {
        ...StyleSheet.absoluteFill,
    },
}));
