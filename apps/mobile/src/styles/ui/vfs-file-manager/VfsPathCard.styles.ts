/** 文件浏览器路径卡片样式：卡片（surface 底浅边）、当前级正文色 / 其余次级灰、分隔箭头淡灰。 */
import {StyleSheet} from 'react-native-unistyles';

export const vfsPathCardStyles = StyleSheet.create(theme => ({
    card: {height: 48, borderRadius: theme.radiusLg, borderWidth: 1, marginBottom: theme.spaceSm, flexDirection: 'row', alignItems: 'center', paddingLeft: theme.spaceMd, overflow: 'hidden', backgroundColor: theme.surface, borderColor: theme.borderLight},
    // 钉住的根一级：不伸缩，后面的路径再长也不挤它。
    pinned: {flexGrow: 0, flexShrink: 0, flexDirection: 'row', alignItems: 'center'},
    trail: {flex: 1, minWidth: 0},
    // 右侧留 12：滚到最右时当前级不贴着卡片边框。
    trailInner: {alignItems: 'center', paddingRight: theme.spaceMd},
    step: {flexDirection: 'row', alignItems: 'center'},
    // 当前级（或处于根时）正文色，其余次级灰。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它）。
    chip: (current: boolean) => ({fontSize: theme.fontLg, lineHeight: theme.lineHeightMd, flexShrink: 0, color: current ? theme.text : theme.textSecondary}),
    current: {fontWeight: '600'},
}));
