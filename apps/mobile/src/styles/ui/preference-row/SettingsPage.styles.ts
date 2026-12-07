/** 设置类页面整页容器样式：统一底色、滚动区、底部动作栏（纯色底 + hairline 顶线）。 */
import {StyleSheet} from 'react-native-unistyles';

export const settingsPageStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    fill: {flex: 1},
    content: {paddingHorizontal: theme.spaceMd},
    groups: {gap: 22},
    headerActionRow: {flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: theme.spaceXs, paddingBottom: 2},
    footerWrap: {position: 'absolute', left: 0, right: 0, bottom: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.borderLight},
    // 顶部悬浮层：贴在滚动区上沿，左右各留 12 与内容同宽；背景透明，内容从它底下穿过。
    topOverlayWrap: {position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: theme.spaceMd, paddingTop: theme.spaceSm},
}));
