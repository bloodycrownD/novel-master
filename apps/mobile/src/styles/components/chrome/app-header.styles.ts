/**
 * App 顶栏样式（exp/unistyles 迁入 src/styles）。
 * 底色 / 基线按列表态、与页面同底、有无附属行分叉（运行时布尔参数）；
 * paddingTop 用运行时 insets，留在组件内联（只装变量）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const appHeaderStyles = StyleSheet.create(theme => ({
    bar: {borderBottomColor: theme.border},
    /** 列表态 / 同底页：与页面同底色；其余用 chrome 头底色。
     * nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它），内联进渲染会失去主题响应。 */
    barSurface: (blended: boolean) => ({backgroundColor: blended ? theme.background : theme.headerBackground}),
    /** 带附属行或与页面同底时不画基线。
     * nm-style: keep-local — 同上：unistyles 动态函数不能内联出样式表。 */
    barBaseline: (bordered: boolean) => ({borderBottomWidth: bordered ? StyleSheet.hairlineWidth : 0}),
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 8,
        paddingBottom: 10,
        minHeight: 48,
    },
    // 列表态（标签行 + 标题行）：顶部留 20，标签行落在状态栏与标题行之间的正中，右侧图标跟着标签居中。
    rowSplit: {paddingTop: 20},
    title: {flex: 1, fontSize: 18, fontWeight: '600', textAlign: 'center', color: theme.text},
    iconBtn: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
    },
    iconPlaceholder: {width: 40},
    // 动作位（「新建」）与菜单按钮（「?」）并排时的间距。
    actionGroup: {flexDirection: 'row', alignItems: 'center', gap: 2},
    // 左侧返回键（或占位）本身占 40，只补超出 40 的部分。
    actionSlot: {margin: -6},
}));
