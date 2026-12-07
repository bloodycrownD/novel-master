import {StyleSheet} from 'react-native-unistyles';

/** 根导航外壳样式：转场白闪防线的稳定混合底，底色取主题（见 RootNavigator 注释）。 */
export const rootNavigatorStyles = StyleSheet.create(theme => ({
    navHost: {flex: 1, backgroundColor: theme.background},
}));
