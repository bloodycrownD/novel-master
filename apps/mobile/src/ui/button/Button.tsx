import React, {type ReactNode} from 'react';
import {Button as PaperButton} from 'react-native-paper';
import type {IconSource} from 'react-native-paper/lib/typescript/components/Icon';
import {useTheme} from '@/ui/theme/ThemeContext';

export type ButtonTone = 'primary' | 'danger' | 'neutral';

type Props = {
    children: ReactNode;
    onPress: () => void;
    mode?: 'text' | 'outlined' | 'contained';
    tone?: ButtonTone;
    icon?: IconSource;
    loading?: boolean;
    disabled?: boolean;
    testID?: string;
    accessibilityLabel?: string;
};

export function Button({children, onPress, mode = 'contained', tone = 'primary', icon, loading, disabled, testID, accessibilityLabel}: Props) {
    const {tokens} = useTheme();

    // 实心：底色是色调色、字用「色调色上的文字」；描边/纯文字：没有底色，字直接用色调色。
    let foreground: string;
    let background: string | undefined;
    if (tone === 'primary') {
        foreground = mode === 'contained' ? tokens.onPrimary : tokens.primary;
        background = tokens.primary;
    } else if (tone === 'danger') {
        foreground = mode === 'contained' ? tokens.onPrimary : tokens.danger;
        background = tokens.danger;
    } else {
        foreground = mode === 'contained' ? tokens.onSurfaceVariant : tokens.text;
        background = tokens.surfaceVariant;
    }

    return (
        <PaperButton
            mode={mode}
            icon={icon}
            loading={loading}
            disabled={disabled}
            testID={testID}
            accessibilityLabel={accessibilityLabel}
            onPress={disabled ? undefined : onPress}
            buttonColor={mode === 'contained' ? background : undefined}
            textColor={foreground}
        >
            {children}
        </PaperButton>
    );
}
