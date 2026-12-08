/**
 * 云同步进度展示（云同步进度页顶部的卡片：标题、阶段、进度条与不确定态动画）。
 * 卡片外壳由 SettingsCard 提供，本组件只管内容。
 */
import React, {useEffect, useRef} from 'react';
import {ActivityIndicator, Animated, Easing, Text, View} from 'react-native';
import type {CloudSyncProgressUiState} from '@/lib/service/service-set.port';
import {coreT} from '@/lib/infra/i18n/core';
import {cloudSyncProgressPanelStyles} from '@/styles/components/cloud-sync/cloud-sync-progress-panel.styles';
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
            <View style={cloudSyncProgressPanelStyles.body}>
                <ActivityIndicator color={tokens.primary} size="large" />
                <Text style={cloudSyncProgressPanelStyles.title}>{title}</Text>
                <Text style={cloudSyncProgressPanelStyles.phase}>{phaseLabel}</Text>
                <View
                    style={cloudSyncProgressPanelStyles.track}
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
                                cloudSyncProgressPanelStyles.indeterminateFill,
                                // 不确定态脉冲：动画值是运行时变量，留在内联。
                                {opacity: pulse},
                            ]}
                        />
                    ) : (
                        <View
                            style={[
                                cloudSyncProgressPanelStyles.fill,
                                // 进度宽度是运行时变量，留在内联。
                                {width: `${percent}%`},
                            ]}
                        />
                    )}
                </View>
                <Text style={cloudSyncProgressPanelStyles.percent}>{state?.indeterminate === true ? coreT({key: "ui.cloud_sync.progress_transferring"}) : `${percent}%`}</Text>
                <Text style={cloudSyncProgressPanelStyles.hint}>{coreT({key: "ui.cloud_sync.progress_keep_open"})}</Text>
            </View>
        </SettingsCard>
    );
}

