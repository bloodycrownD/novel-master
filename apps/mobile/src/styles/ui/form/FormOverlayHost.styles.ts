/** 表单浮层宿主样式（纯布局）。 */
import {StyleSheet} from 'react-native-unistyles';

export const formOverlayHostStyles = StyleSheet.create(theme => ({
    wrapper: {flex: 1},
    host: {
        ...StyleSheet.absoluteFill,
        zIndex: 100,
        elevation: 100,
    },
    layer: {
        ...StyleSheet.absoluteFill,
    },
}));
