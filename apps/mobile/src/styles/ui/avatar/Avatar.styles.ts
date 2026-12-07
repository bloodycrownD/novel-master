/** Avatar 样式：尺寸/圆角是 props（动态函数实参），底色取 unistyles 主题（ThemeProvider 喂值）。 */
import {StyleSheet} from 'react-native-unistyles';

export const avatarStyles = StyleSheet.create(theme => ({
    box: (size: number) => ({alignItems: 'center', justifyContent: 'center', overflow: 'hidden', width: size, height: size, borderRadius: size / 4, backgroundColor: theme.surfaceVariant}),
    fill: {width: '100%', height: '100%'},
}));
