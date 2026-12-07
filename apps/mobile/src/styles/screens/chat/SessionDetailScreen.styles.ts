/**
 * 会话详情页样式：布局 + 颜色统一走 unistyles 主题（ThemeProvider 喂值）。
 * 卡片的阴影（iOS shadow* / Android elevation）随卡片一起定义；shadowColor
 * 走主题阴影 token（深浅两套同为黑色，阴影观感不变）。
 */
import {StyleSheet} from 'react-native-unistyles';
import {fill, screenFill, rowHeader} from '@/styles/shared/layout.styles';

export const sessionDetailStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
    scroll: {...fill(theme)},
    scrollContent: {paddingHorizontal: theme.spaceLg, paddingTop: 32, paddingBottom: 40},
    center: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: theme.spaceXxl,
    },
    loadingText: {color: theme.textSecondary},
    titleBlock: {marginBottom: theme.spaceXxl, paddingHorizontal: theme.spaceXs},
    titleRow: {...rowHeader(theme)},
    titleValue: {flex: 1, fontSize: 24, fontWeight: '700', color: theme.text},
    // 右侧弱化铅笔，提示用户标题可点编辑；不喧宾夺主。
    titleEditGlyph: {fontSize: theme.fontXxl, fontWeight: '400', color: theme.textTertiary},
    titleInput: {
        fontSize: 22,
        fontWeight: '600',
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        paddingHorizontal: theme.spaceMd,
        paddingVertical: theme.spaceSm,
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
        gap: theme.spaceMd,
        shadowColor: theme.shadowColor,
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
    cardLabel: {fontSize: theme.fontMd, fontWeight: '500', color: theme.textSecondary},
    cardValue: {fontSize: theme.fontXxl, fontWeight: '600', color: theme.text},
    // 右侧 chevron / 锁图标，暗示是否可点。
    chevron: {fontSize: theme.fontTitle, fontWeight: '500', color: theme.textTertiary},
    // 压缩在途的右侧文字按钮。
    cancelAction: {fontSize: theme.fontXl, fontWeight: '600', color: theme.danger},
    lockHint: {fontSize: theme.fontSm, marginTop: theme.spaceXs, lineHeight: theme.lineHeightXs, color: theme.textTertiary},
}));
