import {StyleSheet} from 'react-native-unistyles';

/** Stack 页面屏根样式：不透明主题底（fix-E 防御，见 StackScreenLayout 注释）。 */
export const stackScreenLayoutStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
}));
