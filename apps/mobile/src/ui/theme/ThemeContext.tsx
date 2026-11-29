/**
 * 主题 context：值面由 shell/providers/ThemeProvider.tsx 仲裁后给出。
 */
import {createContext, useContext} from 'react';
import type {Result} from '@novel-master/core/errors';
import type {MaterialScheme} from './scheme';
import type {ThemeMode, ThemeTokens} from './tokens';

export type PersistResult = Result<void, Error>;

export interface ThemeContextValue {
    mode: ThemeMode;
    tokens: ThemeTokens;
    loaded: boolean;
    /** 当前生效的种子色（`#RRGGBB`，大写）：预览值 > 已保存值 > 默认绿色。 */
    seedColor: string;
    /** seedColor 对应的明暗两套 Material 配色（按种子色缓存）；paper 与导航主题都从这里取，不自己再算。 */
    scheme: MaterialScheme;
    followSystem: boolean;
    /** 只改内存，供取色页拖动预览；非法值忽略。 */
    previewSeedColor: (seedColor: string) => void;
    persistSeedColor: (seedColor: string) => Promise<PersistResult>;
    clearSeedColor: () => Promise<PersistResult>;
    setFollowSystem: (next: boolean) => Promise<PersistResult>;
    toggleMode: () => Promise<void>;
}

export const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function useTheme(): ThemeContextValue {
    const ctx = useContext(ThemeContext);
    if (!ctx) {
        // nm-throw: keep — UI 错误边界语义：hook 契约护栏，渲染期抛给错误边界
        throw new Error('useTheme must be used within ThemeProvider');
    }
    return ctx;
}
