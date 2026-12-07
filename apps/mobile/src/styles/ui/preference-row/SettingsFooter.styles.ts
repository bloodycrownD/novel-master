/** 设置页底部动作栏排版（纯布局；底色/安全区/顶线在 SettingsPage 的 footerWrap）。 */
import {StyleSheet} from 'react-native-unistyles';

export const settingsFooterStyles = StyleSheet.create(theme => ({
    bar: {flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: theme.spaceMd, paddingTop: 10, paddingBottom: theme.spaceXl},
    secondary: {flexGrow: 0, flexShrink: 0, flexBasis: 96},
    primary: {flex: 1},
}));
