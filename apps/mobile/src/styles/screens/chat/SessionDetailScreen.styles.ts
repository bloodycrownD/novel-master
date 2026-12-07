/**
 * 会话详情页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 * 卡片的阴影（iOS shadow* / Android elevation）随卡片一起定义；shadowColor
 * 用固定黑——主题没有阴影 token，明暗两态阴影同为黑色低透明度（报告已登记）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const sessionDetailStyles = StyleSheet.create(theme => ({
    root: {flex: 1, backgroundColor: theme.background},
    scroll: {flex: 1},
    scrollContent: {paddingHorizontal: 16, paddingTop: 32, paddingBottom: 40},
    center: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
    },
    loadingText: {color: theme.textSecondary},
    titleBlock: {marginBottom: 24, paddingHorizontal: 4},
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    titleValue: {flex: 1, fontSize: 24, fontWeight: '700', color: theme.text},
    // 右侧弱化铅笔，提示用户标题可点编辑；不喧宾夺主。
    titleEditGlyph: {fontSize: 16, fontWeight: '400', color: theme.textTertiary},
    titleInput: {
        fontSize: 22,
        fontWeight: '600',
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 8,
        color: theme.text,
        borderColor: theme.border,
    },
    // 卡片：布局 + 浮起阴影 + 色面 + 锁定降透明度（锁定态动态函数实参）。
    // nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖
    // 追踪靠它），内联进渲染会失去主题响应。
    card: (locked: boolean) => ({
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 14,
        padding: 14,
        marginBottom: 14,
        borderWidth: StyleSheet.hairlineWidth,
        gap: 12,
        shadowColor: '#000',
        shadowOffset: {width: 0, height: 1},
        shadowOpacity: 0.06,
        shadowRadius: 3,
        elevation: 2,
        backgroundColor: theme.surface,
        borderColor: theme.borderLight,
        opacity: locked ? 0.6 : 1,
    }),
    // 左侧头像容器：圆形 + 主色 10% tint（primary + '1A'），给卡片"头像感"。
    iconBox: {
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.primary + '1A',
    },
    iconGlyph: {fontSize: 20},
    cardBody: {flex: 1, gap: 2},
    cardLabel: {fontSize: 13, fontWeight: '500', color: theme.textSecondary},
    cardValue: {fontSize: 16, fontWeight: '600', color: theme.text},
    // 右侧 chevron / 锁图标，暗示是否可点。
    chevron: {fontSize: 18, fontWeight: '500', color: theme.textTertiary},
    // 压缩在途的右侧文字按钮。
    cancelAction: {fontSize: 15, fontWeight: '600', color: theme.danger},
    lockHint: {fontSize: 12, marginTop: 4, lineHeight: 16, color: theme.textTertiary},
}));
