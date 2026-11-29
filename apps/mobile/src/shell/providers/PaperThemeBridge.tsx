/**
 * 把 nm 的 token 交给 react-native-paper；必须在 ThemeProvider 内、PaperProvider 外。
 */
import React, {useMemo, type ReactNode} from 'react';
import {PaperProvider} from 'react-native-paper';
import {useTheme} from '@/ui/theme/ThemeContext';
import {PaperTheme} from '@/ui/theme/paper-theme';

export function PaperThemeBridge({children}: {children: ReactNode}) {
    const {tokens, scheme, mode} = useTheme();
    const theme = useMemo(() => PaperTheme.build(tokens, scheme[mode]), [tokens, scheme, mode]);
    return <PaperProvider theme={theme}>{children}</PaperProvider>;
}
