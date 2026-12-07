/**
 * 会话头部 agent / model 标签条样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const chatMetaBarStyles = StyleSheet.create(theme => ({
    bar: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        paddingHorizontal: theme.spaceLg,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
        gap: theme.spaceMd,
    },
    agentCol: {flex: 1, minWidth: 0, gap: 2},
    fieldLabel: {fontSize: theme.fontXs, fontWeight: '600', letterSpacing: 0.02, color: theme.textSecondary},
    agent: {fontSize: theme.fontLg, fontWeight: '600', color: theme.text},
    agentLocked: {opacity: 0.92},
    pressed: {opacity: 0.5},
    metaRight: {
        alignItems: 'flex-end',
        flexShrink: 1,
        maxWidth: '58%',
        gap: 2,
    },
    model: {fontSize: theme.fontLg, fontWeight: '600', color: theme.textSecondary},
    tokens: {fontSize: theme.fontSm, color: theme.textTertiary},
}));
