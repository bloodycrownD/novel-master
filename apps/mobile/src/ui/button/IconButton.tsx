import React from 'react';
import {IconButton as PaperIconButton} from 'react-native-paper';
import type {IconSource} from 'react-native-paper/lib/typescript/components/Icon';
import {useUnistyles} from 'react-native-unistyles';
import {MaterialIcons} from '@/lib/infra/icons/material-icons';
import {LineIcon, type LineIconName} from '@/ui/icons/line-icons';

type Props = {
    /** paper 图标名或自定义图标源；与 line 至少给一个，都没给时渲染兜底图标。 */
    icon?: IconSource;
    /** 单线图标；传了优先于 icon，颜色跟随 tone / selected / disabled。 */
    line?: LineIconName;
    /** disabled 时卸掉，禁用态不能靠调用方自觉。 */
    onPress: () => void;
    /** 纯图标按钮没有可见文字，朗读只能靠它。 */
    accessibilityLabel: string;
    selected?: boolean;
    tone?: 'neutral' | 'primary' | 'danger';
    disabled?: boolean;
    testID?: string;
};

/** 字体里不存在的名字渲染出来是问号；兜底成「未知」图标，名字写错时界面不破相。 */
const FALLBACK_ICON = 'help-circle-outline';

export function IconButton({icon, line, onPress, accessibilityLabel, selected = false, tone = 'neutral', disabled = false, testID}: Props) {
    const {theme} = useUnistyles();
    const iconName = typeof icon === 'string' && !MaterialIcons.exists(icon) ? FALLBACK_ICON : icon ?? FALLBACK_ICON;

    let iconColor: string;
    let containerColor: string | undefined;
    if (disabled) {
        iconColor = theme.textTertiary;
    } else if (selected) {
        iconColor = theme.onPrimaryContainer;
        containerColor = theme.primaryContainer;
    } else if (tone === 'primary') {
        iconColor = theme.primary;
    } else if (tone === 'danger') {
        iconColor = theme.danger;
    } else {
        iconColor = theme.textSecondary;
    }

    return (
        <PaperIconButton icon={line != null ? () => <LineIcon name={line} color={iconColor} size={22} /> : iconName} onPress={disabled ? undefined : onPress} accessibilityLabel={accessibilityLabel} disabled={disabled} testID={testID} iconColor={iconColor} containerColor={containerColor} />
    );
}
