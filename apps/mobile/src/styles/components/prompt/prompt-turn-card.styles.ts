/**
 * 提示词轮摘要卡样式（exp/unistyles 迁入 src/styles）。
 * 外层轮卡 = FormSectionCard 形态（智能体配置卡片体系）：surfaceElevated 底、
 * 16 圆角、浅阴影 + elevation 浮起；子卡的 3px 左条负责表达嵌套从属，本层不画竖线。
 * role 徽标按 isUser 分叉（user 主蓝底白字，assistant/system 中性灰底正文色）；
 * 阴影色走 theme.shadowColor（阴影参数保留字面量）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const promptTurnCardStyles = StyleSheet.create(theme => ({
    card: {
        marginBottom: theme.spaceMd,
        padding: theme.spaceLg,
        borderRadius: theme.radiusLg,
        borderWidth: StyleSheet.hairlineWidth,
        shadowColor: theme.shadowColor,
        shadowOffset: {width: 0, height: 1},
        shadowOpacity: 0.08,
        shadowRadius: 3,
        elevation: 2,
        backgroundColor: theme.surfaceElevated,
        borderColor: theme.borderLight,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
    },
    // role 徽标 pill（对齐 .config-block-card__badge：2×8 内衬 / 6 圆角 / 11·600）。
    role: (isUser: boolean) => ({
        fontSize: theme.fontXs,
        fontWeight: '600',
        paddingVertical: 2,
        paddingHorizontal: theme.spaceSm,
        borderRadius: 6,
        overflow: 'hidden',
        backgroundColor: isUser ? theme.primary : theme.bgSecondary,
        color: isUser ? theme.alwaysWhite : theme.text,
    }),
    summary: {fontSize: theme.fontMd, lineHeight: theme.lineHeightSm, flexShrink: 1, flexGrow: 1, color: theme.text},
    meta: {fontSize: theme.fontXs, lineHeight: theme.lineHeightXs, flexShrink: 1, flexGrow: 1, color: theme.textTertiary},
    chevron: {fontSize: theme.fontXxl, color: theme.textTertiary},
    body: {marginTop: theme.spaceMd, gap: theme.spaceMd},
}));
