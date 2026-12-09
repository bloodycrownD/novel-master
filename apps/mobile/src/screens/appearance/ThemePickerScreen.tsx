/**
 * 主题色取色页：拖动即时预览，手势结束即落盘；「恢复默认」清键。
 */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Text} from 'react-native';
import {SeedColorPanel} from '@/components/appearance/SeedColorPanel';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {useToast} from '@/ui/toast/toast-context';
import {useTheme} from '@/ui/theme/ThemeContext';
import {Scheme} from '@/ui/theme/scheme';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {themePickerStyles as styles} from '@/styles/screens/appearance/ThemePickerScreen.styles';

export function ThemePickerScreen() {
    const {seedColor, previewSeedColor, persistSeedColor, clearSeedColor} = useTheme();
    const {showToast} = useToast();
    const [panelColor, setPanelColor] = useState(seedColor);
    // 手势未落定就离开页面时，把最后一次预览值落盘，不让预览色只活在内存里。
    const pendingPreview = useRef<string | undefined>(undefined);
    const persistRef = useRef(persistSeedColor);
    useEffect(() => {
        persistRef.current = persistSeedColor;
    }, [persistSeedColor]);
    useEffect(() => () => {
        const hex = pendingPreview.current;
        if (hex !== undefined) {
            persistRef.current(hex);
        }
    }, []);

    const handlePreview = useCallback((hex: string) => {
        pendingPreview.current = hex;
        previewSeedColor(hex);
    }, [previewSeedColor]);

    const handleComplete = useCallback(async (hex: string) => {
        pendingPreview.current = undefined;
        const saved = await persistSeedColor(hex);
        if (!saved.ok) {
            showToast(ToastMessage.toast(coreT({key: 'ui.common.save_failed'}), saved.error), {kind: 'error'});
        }
    }, [persistSeedColor, showToast]);

    const handleReset = useCallback(async () => {
        pendingPreview.current = undefined;
        setPanelColor(Scheme.DEFAULT_SEED_COLOR);
        const saved = await clearSeedColor();
        if (!saved.ok) {
            showToast(ToastMessage.toast(coreT({key: 'ui.common.save_failed'}), saved.error), {kind: 'error'});
        }
    }, [clearSeedColor, showToast]);

    const resetLabel = coreT({key: 'ui.theme.reset_default'});

    return (
        <SettingsPage testID="theme-picker">
            <SettingsCard testID="theme-picker-color">
                <Text style={styles.value}>{seedColor}</Text>
                <SeedColorPanel key={panelColor} initialColor={panelColor} onPreview={handlePreview} onComplete={handleComplete} />
            </SettingsCard>
            <PreferenceGroup>
                <PreferenceRow testID="theme-picker-reset" accessibilityLabel={resetLabel} icon="restore" title={resetLabel} onPress={handleReset} />
            </PreferenceGroup>
        </SettingsPage>
    );
}
