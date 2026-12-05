import React, {type ReactNode} from 'react';
import {StyleSheet} from 'react-native';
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
    /** 紧凑高度（36），用于顶栏附属行这类高度受限的位置。 */
    compact?: boolean;
    /** 指定文字（与图标）颜色，覆盖按色调算出来的默认值；用于弹窗里「主色钮配白字」「取消配淡灰字」这类搭配。 */
    foreground?: string;
};

export function Button({children, onPress, mode = 'contained', tone = 'primary', icon, loading, disabled, testID, accessibilityLabel, compact = false, foreground: foregroundOverride}: Props) {
    const {tokens} = useTheme();

    // 实心：底色是色调色、字用「色调色上的文字」；描边/纯文字：没有底色，字直接用色调色。
    let foreground: string;
    let background: string | undefined;
    if (tone === 'primary') {
        foreground = mode === 'contained' ? tokens.onPrimary : tokens.primary;
        background = tokens.primary;
    } else if (tone === 'danger') {
        foreground = mode === 'contained' ? tokens.alwaysWhite : tokens.danger;
        background = tokens.danger;
    } else {
        foreground = mode === 'contained' ? tokens.onSurfaceVariant : tokens.text;
        background = tokens.surfaceVariant;
    }
    if (foregroundOverride != null) {
        foreground = foregroundOverride;
    }

    return (
        <PaperButton
            mode={mode}
            compact={compact}
            contentStyle={compact ? styles.compact : undefined}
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

const styles = StyleSheet.create({
    compact: {height: 36},
});
