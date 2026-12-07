/**
 * 云同步进度卡样式（exp/unistyles 迁入 src/styles）。
 * 卡片外壳由 SettingsCard 提供，这里只管内容。
 */
import {StyleSheet} from 'react-native-unistyles';

export const cloudSyncProgressPanelStyles = StyleSheet.create(theme => ({
    body: {
        alignItems: 'center',
        gap: theme.spaceMd,
        paddingVertical: theme.spaceMd,
    },
    title: {
        fontSize: 20,
        fontWeight: '600',
        marginTop: theme.spaceXs,
        color: theme.text,
    },
    phase: {
        fontSize: theme.fontXl,
        textAlign: 'center',
        lineHeight: 22,
        color: theme.textSecondary,
    },
    track: {
        alignSelf: 'stretch',
        height: 10,
        borderRadius: 5,
        overflow: 'hidden',
        marginTop: theme.spaceSm,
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
        fontSize: theme.fontLg,
        fontWeight: '600',
        color: theme.textSecondary,
    },
    hint: {
        fontSize: theme.fontMd,
        textAlign: 'center',
        lineHeight: theme.lineHeightSm,
        marginTop: theme.spaceXs,
        color: theme.textSecondary,
    },
}));
