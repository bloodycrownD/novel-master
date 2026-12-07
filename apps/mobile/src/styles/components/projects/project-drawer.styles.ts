/**
 * 项目侧边栏样式（exp/unistyles 迁入 src/styles）。
 * 多选态整套（顶栏 + 底部胶囊）由 BatchMode（top="self"）统一渲染。
 */
import {StyleSheet} from 'react-native-unistyles';

export const projectDrawerStyles = StyleSheet.create(theme => ({
    body: {
        flex: 1,
    },
    // 普通态的标题行：标题标签在左、「新建」贴右；多选态整段让给 BatchMode 的顶栏行。
    header: {
        minHeight: 56,
        paddingLeft: 16,
        flexDirection: 'row',
        alignItems: 'center',
    },
    // 标题是主色浅底的标签胶囊，宽度随文字。
    titleTag: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: theme.dialogCornerRadius,
        backgroundColor: theme.primaryContainer,
    },
    titleTagText: {color: theme.onPrimaryContainer, fontWeight: '600'},
    grow: {
        flex: 1,
    },
    listContent: {
        paddingHorizontal: 12,
        paddingTop: 4,
    },
    empty: {
        textAlign: 'center',
        marginTop: 32,
        color: theme.textSecondary,
    },
    /** 侧边栏面板底色（Drawer 的 panelStyle prop）。 */
    drawerPanel: {backgroundColor: theme.background},
}));
