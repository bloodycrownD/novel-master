/**
 * 「恢复默认」按钮：把种子色清回默认绿色。
 */
import React from 'react';
import {Pressable, StyleSheet, Text} from 'react-native';
import {coreT} from '@/i18n/core';
import type {ThemeTokens} from '@/ui/theme/tokens';

type Props = {
    tokens: ThemeTokens;
    onPress: () => void;
};

export function ResetSeedColorButton({tokens, onPress}: Props) {
    return (
        <Pressable role="button" accessibilityLabel={coreT({key: "ui.theme.reset_default"})} onPress={onPress} style={({pressed}) => [styles.button, {backgroundColor: tokens.primaryContainer, opacity: pressed ? 0.7 : 1}]}>
            <Text style={[styles.label, {color: tokens.onPrimaryContainer}]}>{coreT({key: "ui.theme.reset_default"})}</Text>
        </Pressable>
    );
}

const styles = StyleSheet.create({
    button: {marginTop: 24, paddingVertical: 12, paddingHorizontal: 24, borderRadius: 20, alignSelf: 'center'},
    label: {fontSize: 15, fontWeight: '600'},
});
