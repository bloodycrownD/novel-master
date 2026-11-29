import React from 'react';
import {IconButton as PaperIconButton} from 'react-native-paper';
import type {IconSource} from 'react-native-paper/lib/typescript/components/Icon';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    icon: IconSource;
    /** disabled 时卸掉，禁用态不能靠调用方自觉。 */
    onPress: () => void;
    /** 纯图标按钮没有可见文字，朗读只能靠它。 */
    accessibilityLabel: string;
    selected?: boolean;
    tone?: 'neutral' | 'danger';
    disabled?: boolean;
    testID?: string;
};

export function IconButton({icon, onPress, accessibilityLabel, selected = false, tone = 'neutral', disabled = false, testID}: Props) {
    const {tokens} = useTheme();

    let iconColor: string;
    let containerColor: string | undefined;
    if (disabled) {
        iconColor = tokens.textTertiary;
    } else if (selected) {
        iconColor = tokens.onPrimaryContainer;
        containerColor = tokens.primaryContainer;
    } else if (tone === 'danger') {
        iconColor = tokens.danger;
    } else {
        iconColor = tokens.textSecondary;
    }

    return (
        <PaperIconButton icon={icon} onPress={disabled ? undefined : onPress} accessibilityLabel={accessibilityLabel} disabled={disabled} testID={testID} iconColor={iconColor} containerColor={containerColor} />
    );
}
