/**
 * 会话头部 agent / model 标签条样式（exp/unistyles 迁入 src/styles）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const chatMetaBarStyles = StyleSheet.create(theme => ({
    bar: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: theme.border,
        gap: 12,
    },
    agentCol: {flex: 1, minWidth: 0, gap: 2},
    fieldLabel: {fontSize: 11, fontWeight: '600', letterSpacing: 0.02, color: theme.textSecondary},
    agent: {fontSize: 14, fontWeight: '600', color: theme.text},
    agentLocked: {opacity: 0.92},
    pressed: {opacity: 0.5},
    metaRight: {
        alignItems: 'flex-end',
        flexShrink: 1,
        maxWidth: '58%',
        gap: 2,
    },
    model: {fontSize: 14, fontWeight: '600', color: theme.textSecondary},
    tokens: {fontSize: 12, color: theme.textTertiary},
}));
