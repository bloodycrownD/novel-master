/** 数字步进器样式：surfaceVariant 底全圆角胶囊槽、加减按钮与数值。 */
import {StyleSheet} from 'react-native-unistyles';
import {disabledOpacity} from '@/styles/shared/control.styles';

// slotDisabled 与共享预设 disabledOpacity 逐项一致 → 工厂体内展开预设函数（函数形态随
// 主题重算，形态约定见 shared/control.styles 头注）。
export const stepperStyles = StyleSheet.create(theme => ({
    slot: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        height: 38,
        paddingVertical: 1,
        backgroundColor: theme.surfaceVariant,
        borderRadius: theme.radiusFull,
    },
    button: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    count: {
        minWidth: 44,
        textAlign: 'center',
        fontSize: theme.fontXl,
        fontWeight: '600',
        fontVariant: ['tabular-nums'],
        color: theme.text,
    },
    slotDisabled: {...disabledOpacity(theme)},
}));
