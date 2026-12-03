/**
 * 云同步进度展示（云同步进度页顶部的卡片：标题、阶段、进度条与不确定态动画）。
 * 卡片外壳由 SettingsCard 提供，本组件只管内容。
 */
import React, {useEffect, useRef} from 'react';
import {ActivityIndicator, Animated, Easing, StyleSheet, Text, View} from 'react-native';
import type {CloudSyncProgressUiState} from '@/lib/service/service-set.port';
import {coreT} from '@/i18n/core';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    title: string;
    state: CloudSyncProgressUiState | null;
};

export function CloudSyncProgressPanel({title, state}: Props) {
    const {tokens} = useTheme();
    const pulse = useRef(new Animated.Value(0.35)).current;

    useEffect(() => {
        if (state?.indeterminate !== true) {
            pulse.setValue(0.35);
            return;
        }
        const pulseSequence = Animated.sequence([
            Animated.timing(pulse, {
                toValue: 0.95,
                duration: 900,
                easing: Easing.inOut(Easing.ease),
                useNativeDriver: true,
            }),
            Animated.timing(pulse, {
                toValue: 0.35,
                duration: 900,
                easing: Easing.inOut(Easing.ease),
                useNativeDriver: true,
            }),
        ]);
        const loop = Animated.loop(pulseSequence);
        loop.start();
        return () => loop.stop();
    }, [state?.indeterminate, pulse]);

    const progress = state?.progress ?? 0;
    const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);
    const phaseLabel = state?.label ?? coreT({key: "ui.cloud_sync.progress_syncing"});

    return (
        <SettingsCard testID="cloud-sync-progress-card">
            <View style={styles.body}>
                <ActivityIndicator color={tokens.primary} size="large" />
                <Text style={[styles.title, {color: tokens.text}]}>{title}</Text>
                <Text style={[styles.phase, {color: tokens.textSecondary}]}>{phaseLabel}</Text>
                <View
                    style={[styles.track, {backgroundColor: tokens.bgSecondary}]}
                    accessibilityRole="progressbar"
                    accessibilityValue={{
                        min: 0,
                        max: 100,
                        now: percent,
                    }}
                >
                    {state?.indeterminate === true ? (
                        <Animated.View
                            style={[
                                styles.indeterminateFill,
                                {
                                    backgroundColor: tokens.primary,
                                    opacity: pulse,
                                },
                            ]}
                        />
                    ) : (
                        <View
                            style={[
                                styles.fill,
                                {
                                    backgroundColor: tokens.primary,
                                    width: `${percent}%`,
                                },
                            ]}
                        />
                    )}
                </View>
                <Text style={[styles.percent, {color: tokens.textSecondary}]}>{state?.indeterminate === true ? coreT({key: "ui.cloud_sync.progress_transferring"}) : `${percent}%`}</Text>
                <Text style={[styles.hint, {color: tokens.textSecondary}]}>{coreT({key: "ui.cloud_sync.progress_keep_open"})}</Text>
            </View>
        </SettingsCard>
    );
}

const styles = StyleSheet.create({
    body: {
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
    },
    title: {
        fontSize: 20,
        fontWeight: '600',
        marginTop: 4,
    },
    phase: {
        fontSize: 15,
        textAlign: 'center',
        lineHeight: 22,
    },
    track: {
        alignSelf: 'stretch',
        height: 10,
        borderRadius: 5,
        overflow: 'hidden',
        marginTop: 8,
    },
    fill: {
        height: '100%',
        borderRadius: 5,
    },
    indeterminateFill: {
        height: '100%',
        width: '45%',
        borderRadius: 5,
    },
    percent: {
        fontSize: 14,
        fontWeight: '600',
    },
    hint: {
        fontSize: 13,
        textAlign: 'center',
        lineHeight: 18,
        marginTop: 4,
    },
});
