/**
 * 主题色取色页：拖动即时预览，手势结束即落盘；「恢复默认」清键。
 */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {ResetSeedColorButton} from '@/lib/components/appearance/ResetSeedColorButton';
import {SeedColorPanel} from '@/lib/components/appearance/SeedColorPanel';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {useToast} from '@/ui/toast/toast-context';
import {useTheme} from '@/ui/theme/ThemeContext';
import {Scheme} from '@/ui/theme/scheme';

export function ThemePickerScreen() {
    const {tokens, seedColor, previewSeedColor, persistSeedColor, clearSeedColor} = useTheme();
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
            showToast(ToastMessage.toast(coreT({key: "ui.common.save_failed"}), saved.error));
        }
    }, [persistSeedColor, showToast]);

    const handleReset = useCallback(async () => {
        pendingPreview.current = undefined;
        setPanelColor(Scheme.DEFAULT_SEED_COLOR);
        const saved = await clearSeedColor();
        if (!saved.ok) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.save_failed"}), saved.error));
        }
    }, [clearSeedColor, showToast]);

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            <Text style={[styles.value, {color: tokens.textSecondary}]}>{seedColor}</Text>
            <SeedColorPanel key={panelColor} initialColor={panelColor} onPreview={handlePreview} onComplete={handleComplete} />
            <ResetSeedColorButton tokens={tokens} onPress={handleReset} />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1, paddingHorizontal: 20, paddingTop: 16},
    value: {fontSize: 15, textAlign: 'center', marginBottom: 16, fontVariant: ['tabular-nums']},
});
