/**
 * 对话页头部两行（标签行 / 标题行）样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const chatSubrowStyles = StyleSheet.create(theme => ({
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
        paddingHorizontal: theme.spaceLg,
        paddingTop: 2,
        paddingBottom: theme.spaceSm,
    },
    tabsRow: {paddingHorizontal: theme.spaceLg},
    // 内容区仍占 58（48 + 原 10 的底留白），但不再整体上抬：标题与按钮在两行之间垂直居中。
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceXs,
        paddingHorizontal: theme.spaceSm,
        // 顶部补 14：文字在行框里天然偏上，补完才落在「标签行底 → 首张卡片顶」这段的正中。
        paddingTop: 14,
        minHeight: 64,
    },
    // 标题位吃掉按钮组以外的全部宽度：按钮组才贴右；路径在位内超长时中间省略。
    heading: {flex: 1, minWidth: 0},
    // 不写 flex: 1：它的 flexBasis 是 0，放进纵向容器（标签槽）时高度会塌成 0，胶囊就被钉到零高盒子的顶边、比右侧图标低半格；
    // 只给 grow / shrink、basis 保持 auto，横向（整行）纵向（标签槽）两种父容器里都按内容定尺寸。
    tabs: {flexGrow: 1, flexShrink: 1},
}));
