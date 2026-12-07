import {StyleSheet} from 'react-native-unistyles';
import {screenFill} from '../../shared/layout.styles';

/** 根导航外壳样式：转场白闪防线的稳定混合底，底色取主题（见 RootNavigator 注释）。 */
export const rootNavigatorStyles = StyleSheet.create(theme => ({
    navHost: {...screenFill(theme)},
}));
