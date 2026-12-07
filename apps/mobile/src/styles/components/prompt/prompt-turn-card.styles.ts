/**
 * 提示词轮摘要卡样式（exp/unistyles 迁入 src/styles）。
 * 外层轮卡 = FormSectionCard 形态（智能体配置卡片体系）：surfaceElevated 底、
 * 16 圆角、浅阴影 + elevation 浮起；子卡的 3px 左条负责表达嵌套从属，本层不画竖线。
 * role 徽标按 isUser 分叉（user 主蓝底白字，assistant/system 中性灰底正文色）；
 * shadowColor 保留 #000 字面量（ThemeTokens 无阴影 token）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const promptTurnCardStyles = StyleSheet.create(theme => ({
    card: {
        marginBottom: 12,
        padding: 16,
        borderRadius: 16,
        borderWidth: StyleSheet.hairlineWidth,
        shadowColor: '#000',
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
        gap: 8,
    },
    // role 徽标 pill（对齐 .config-block-card__badge：2×8 内衬 / 6 圆角 / 11·600）。
    role: (isUser: boolean) => ({
        fontSize: 11,
        fontWeight: '600',
        paddingVertical: 2,
        paddingHorizontal: 8,
        borderRadius: 6,
        overflow: 'hidden',
        backgroundColor: isUser ? theme.primary : theme.bgSecondary,
        color: isUser ? theme.alwaysWhite : theme.text,
    }),
    summary: {fontSize: 13, lineHeight: 18, flexShrink: 1, flexGrow: 1, color: theme.text},
    meta: {fontSize: 11, lineHeight: 16, flexShrink: 1, flexGrow: 1, color: theme.textTertiary},
    chevron: {fontSize: 16, color: theme.textTertiary},
    body: {marginTop: 12, gap: 12},
}));
