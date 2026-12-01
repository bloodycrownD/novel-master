import React from 'react';
import {IconButton as PaperIconButton} from 'react-native-paper';
import type {IconSource} from 'react-native-paper/lib/typescript/components/Icon';
import {MaterialIcons} from '@/lib/icons/material-icons';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    icon: IconSource;
    /** disabled 时卸掉，禁用态不能靠调用方自觉。 */
    onPress: () => void;
    /** 纯图标按钮没有可见文字，朗读只能靠它。 */
    accessibilityLabel: string;
    selected?: boolean;
    tone?: 'neutral' | 'danger';
    /** 新建类入口：主色浅底的圆 + 主文字色的图标。 */
    filled?: boolean;
    disabled?: boolean;
    testID?: string;
};

/** 字体里不存在的名字渲染出来是问号；兜底成「未知」图标，名字写错时界面不破相。 */
const FALLBACK_ICON = 'help-circle-outline';

export function IconButton({icon, onPress, accessibilityLabel, selected = false, tone = 'neutral', filled = false, disabled = false, testID}: Props) {
    const {tokens} = useTheme();
    const iconName = typeof icon === 'string' && !MaterialIcons.exists(icon) ? FALLBACK_ICON : icon;

    let iconColor: string;
    let containerColor: string | undefined;
    if (disabled) {
        iconColor = tokens.textTertiary;
    } else if (selected) {
        iconColor = tokens.onPrimaryContainer;
        containerColor = tokens.primaryContainer;
    } else if (filled) {
        iconColor = tokens.text;
        containerColor = tokens.primary + '2E';
    } else if (tone === 'danger') {
        iconColor = tokens.danger;
    } else {
        iconColor = tokens.textSecondary;
    }

    return (
        <PaperIconButton icon={iconName} onPress={disabled ? undefined : onPress} accessibilityLabel={accessibilityLabel} disabled={disabled} testID={testID} iconColor={iconColor} containerColor={containerColor} />
    );
}
