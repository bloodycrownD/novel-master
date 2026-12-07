/**
 * 云同步进度卡样式（exp/unistyles 迁入 src/styles）。
 * 卡片外壳由 SettingsCard 提供，这里只管内容。
 */
import {StyleSheet} from 'react-native-unistyles';

export const cloudSyncProgressPanelStyles = StyleSheet.create(theme => ({
    body: {
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
    },
    title: {
        fontSize: 20,
        fontWeight: '600',
        marginTop: 4,
        color: theme.text,
    },
    phase: {
        fontSize: 15,
        textAlign: 'center',
        lineHeight: 22,
        color: theme.textSecondary,
    },
    track: {
        alignSelf: 'stretch',
        height: 10,
        borderRadius: 5,
        overflow: 'hidden',
        marginTop: 8,
        backgroundColor: theme.bgSecondary,
    },
    fill: {
        height: '100%',
        borderRadius: 5,
        backgroundColor: theme.primary,
    },
    indeterminateFill: {
        height: '100%',
        width: '45%',
        borderRadius: 5,
        backgroundColor: theme.primary,
    },
    percent: {
        fontSize: 14,
        fontWeight: '600',
        color: theme.textSecondary,
    },
    hint: {
        fontSize: 13,
        textAlign: 'center',
        lineHeight: 18,
        marginTop: 4,
        color: theme.textSecondary,
    },
}));
